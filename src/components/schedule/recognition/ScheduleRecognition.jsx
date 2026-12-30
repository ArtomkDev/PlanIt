import React, { useEffect, useRef, useState } from 'react';
import { Image, Linking, Platform, StyleSheet, Text, View } from 'react-native';
import { Camera, Crop, FileText, Images, Trash } from 'phosphor-react-native';
import { useScheduleData } from '../../../context/ScheduleProvider';
import { cloudRecognitionEnabled, localRecognitionEnabled, recognitionDebug } from '../../../config/scheduleRecognition';
import { useAccountAccess } from '../../../pages/Settings/AccountAccessContext';
import useAppTheme from '../../../hooks/useAppTheme';
import useRecognitionQuota from '../../../hooks/useRecognitionQuota';
import { getLocale, t } from '../../../utils/i18n';
import { recordLog } from '../../../utils/appLog';
import { aiFailureCode } from '../../../services/aiDiagnostics';
import { useTimeFormat } from '../../../context/TimeFormatContext';
import { useAppDialog } from '../../../context/AppDialogContext';
import { getLegalDocumentBrowserUrl } from '../../../utils/legalDocumentLinks';
import { buildRecognizedSchedule, createRecognitionDraft } from '../../../utils/scheduleRecognition';
import {
  MAX_PHOTOS, pickRecognitionSource, releaseSource, reportRecognition,
} from '../../../services/scheduleRecognitionService';
import AppButton from '../../ui/AppButton';
import AiAgeConfirmation from '../../privacy/AiAgeConfirmation';
import IconButton from '../../ui/IconButton';
import RecognitionReview from './RecognitionReview';
import RecognitionQuota from './RecognitionQuota';

const errors = new Set(['size', 'invalid', 'webpage', 'convert', 'camera_denied', 'verification', 'unreadable',
  'rejected', 'not_schedule', 'limit', 'cache_miss', 'duplicate', 'incomplete', 'slot_time']);

export default function ScheduleRecognition({ session, hidden, onPreview, scrollToTop }) {
  const { guest, lang, user } = useScheduleData();
  const { colors } = useAppTheme();
  const exampleOnly = !cloudRecognitionEnabled && !localRecognitionEnabled;
  const { sources, changeSources, result, setResult } = session;
  const { draft, requestId, reported, reviewing } = result || {};
  const { adult, age, isPremium, quotaRevision } = useAccountAccess();
  const cloud = useRecognitionQuota({
    enabled: cloudRecognitionEnabled, guest, uid: user?.uid, cache: session.cache, isPremium, quotaRevision,
  });
  const reuseOnly = cloud.canReuse && !requestId;
  const [historyOpen, setHistoryOpen] = useState(false);
  const clock = useTimeFormat();
  const dialog = useAppDialog();
  const [editing, setEditing] = useState(null);
  const [localJob, setLocalJob] = useState(null);
  const canRecognize = cloudRecognitionEnabled && adult && sources.length > 0 && (!cloud.exhausted || reuseOnly || cloud.canRecover);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const active = useRef(null);
  const copy = (key, params) => t('recognition.' + key, lang, params);

  useEffect(() => () => {
    active.current?.abort();
    active.current = null;
  }, []);

  const run = async (action, operation) => {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(action);
    setError(null);
    const timer = action === 'pick' ? null : setTimeout(() => controller.abort(new Error('timeout')), 125_000);
    try {
      await operation(controller.signal);
      if (controller.signal.aborted) throw new Error('unavailable');
    } catch (reason) {
      if (active.current !== controller || reason.message === 'paused') return;
      if (action !== 'scan' && action !== 'report') {
        recordLog('error', `AI recognition ${action} failed`, { code: controller.signal.aborted ? 'timeout' : aiFailureCode(reason) });
      }
      if (action === 'local' && reason.message === 'not_schedule' && sources.some(file => file.photo)) {
        setError(cloudRecognitionEnabled ? 'local_photo_retry' : 'local_photo_unreadable');
      } else if (action === 'remove') setError('history_error');
      else setError(errors.has(reason.message) ? reason.message : 'unavailable');
    } finally {
      clearTimeout(timer);
      if (active.current === controller) {
        active.current = null;
        setBusy(null);
      }
    }
  };

  const updateSelection = next => {
    changeSources(next);
    setError(null);
  };

  const pick = (type, dropped) => run('pick', async signal => {
    const added = await pickRecognitionSource(type, sources, dropped);
    if (signal.aborted) await Promise.allSettled(added.map(releaseSource));
    else if (added.length) updateSelection([...sources, ...added]);
  });

  const patchResult = values => setResult(current => ({ ...current, ...values }));
  const preview = (next = draft) => {
    try {
      const scheduleData = buildRecognizedSchedule(next);
      setError(null);
      onPreview({ fromFile: true, recognized: true, exampleOnly, scheduleName: scheduleData.name, scheduleData });
    } catch (reason) {
      recordLog('error', 'AI recognition preview failed', { code: aiFailureCode(reason) });
      setError(errors.has(reason.message) ? reason.message : 'incomplete');
    }
  };
  const showDraft = values => {
    setError(null);
    patchResult({ ...values, reviewing: true, ...(values.draft && { original: values.draft }) });
    scrollToTop();
  };
  const resumeDraft = () => showDraft({});
  const resetDraft = async () => {
    const confirmed = await dialog.confirm({
      title: copy('restore_confirm'), confirmLabel: copy('restore'), destructive: true,
    });
    if (!confirmed) return;
    setResult(current => current?.original === result.original ? { ...current, draft: current.original } : current);
    setError(null);
    scrollToTop();
  };

  const openDraft = (data, id, reused = false) => {
    showDraft({ draft: createRecognitionDraft(data, t('common.default_schedule', lang)), requestId: id, reported: false, restored: false, reused });
  };

  const restore = entry => {
    try {
      const draft = createRecognitionDraft(entry.draft, t('common.default_schedule', lang));
      showDraft({ draft, requestId: null, restored: true, reused: false });
    } catch (error) {
      recordLog('error', 'AI recognition history restore failed', { code: aiFailureCode(error) });
      setError('history_error');
    }
  };

  const remove = entry => run('remove', async signal => {
    if (await dialog.confirm({ title: copy('history_confirm'), confirmLabel: t('common.delete', lang), destructive: true })
      && !signal.aborted) await cloud.removeResult(entry.requestId);
  });

  const readLocal = () => run('local', async signal => {
    if (localRecognitionEnabled && adult) {
      const { readLocalSchedule } = require('../../../services/recognition/localSchedule');
      const result = await readLocalSchedule(sources, signal, setLocalJob);
      if (!signal.aborted) openDraft(result, null);
    }
  });

  const recognize = () => run('scan', async signal => {
    if (!canRecognize) return;
    const result = await cloud.recognize(sources, { adult, consent: !reuseOnly, signal, retry: !!requestId });
    if (!signal.aborted) openDraft(result.draft, result.requestId, result.reused);
  });

  const report = () => run('report', async signal => {
    await reportRecognition(requestId, guest, signal);
    if (!signal.aborted) patchResult({ reported: true });
  });

  if (hidden) return null;
  const secondary = { color: colors.textColor2, fontSize: 14, lineHeight: 20 };
  const button = { themeColors: colors, disabled: !!busy, variant: 'secondary', fullWidth: true };
  const noticeKey = error || cloud.historyError;
  const notice = noticeKey && !(error === 'limit' && cloud.exhausted) &&
    <Text accessibilityRole="alert" accessibilityLiveRegion="polite"
    style={{ color: colors.dangerColor }}>{copy(recognitionDebug && noticeKey === 'verification' ? 'debug_verification' : noticeKey)}</Text>;

  if (editing) {
    const RecognitionCrop = require('./RecognitionCrop').default;
    return <RecognitionCrop source={editing} onCancel={() => setEditing(null)}
      otherBytes={sources.reduce((n, item) => n + (item === editing ? 0 : item.size), 0)}
      onDone={photo => {
        updateSelection(sources.map(item => item === editing ? photo : item));
        setEditing(null);
        releaseSource(editing).catch(() => setError('cleanup'));
      }} />;
  }
  if (reviewing) return <RecognitionReview draft={draft} original={result.original} onReset={resetDraft}
    fromAI={!!requestId || result.restored} onChange={draft => patchResult({ draft })} onPreview={preview}
    allowRefine={cloudRecognitionEnabled && !result.restored && !busy} cloud={cloud} reused={result.reused}
    scrollToTop={scrollToTop} sources={exampleOnly || result.restored ? [] : sources} exampleOnly={exampleOnly} notice={notice}>
    {cloudRecognitionEnabled && !!requestId && <RecognitionQuota cloud={cloud} compact />}
    <AppButton {...button} variant="ghost" label={t(exampleOnly || result.restored ? 'common.back' : 'common.retry', lang)}
      onPress={() => { patchResult({ reviewing: false }); setError(null); scrollToTop(); }} />
    {cloudRecognitionEnabled && !!requestId && <AppButton {...button} variant="ghost" disabled={reported || !!busy} loading={busy === 'report'}
      label={copy(reported ? 'reported' : 'report')} onPress={report} />}
  </RecognitionReview>;

  const LocalReader = localJob && require('../../../services/recognition/localSchedule').LocalReader;
  const canAdd = sources.length < MAX_PHOTOS && sources.every(file => file.photo);
  const picker = <View style={styles.stack}>
    {canAdd && <>
      <AppButton {...button} variant={sources.length ? 'secondary' : 'primary'} icon={Camera} label={copy('camera')} onPress={() => pick('camera')} />
      <AppButton {...button} icon={Images} label={copy('photos')} onPress={() => pick('photos')} />
    </>}
    {!sources.length && <AppButton {...button} icon={FileText} label={copy('document')} onPress={() => pick('document')} />}
    <Text style={secondary}>{copy('limits')}</Text>
  </View>;
  const sourcePicker = Platform.OS === 'web' && canAdd ? React.createElement('div', {
    onDragOver: event => event.preventDefault(),
    onDrop: event => { event.preventDefault(); pick('drop', event.dataTransfer.files); },
  }, picker) : picker;
  return <View style={styles.stack}>
    {!!LocalReader && <LocalReader job={localJob} />}
    {!sources.length && sourcePicker}
    {sources.map((source, index) => <View key={source.uri + index} style={styles.line}>
      {source.photo && <Image source={{ uri: source.uri }} resizeMode="contain" style={styles.thumb} />}
      <Text numberOfLines={2} style={[styles.fileName, { color: colors.textColor }]}>{source.name || copy('photo')}</Text>
      {source.photo && <IconButton icon={Crop} themeColors={colors} disabled={!!busy} accessibilityLabel={copy('edit_photo')}
        tooltip={copy('edit_photo')} onPress={() => { setEditing(source); scrollToTop(); }} />}
      <IconButton icon={Trash} themeColors={colors} iconColor={colors.dangerColor} disabled={!!busy}
        accessibilityLabel={copy('remove', { number: index + 1 })} onPress={() => {
          updateSelection(sources.filter((_, i) => i !== index));
          releaseSource(source).catch(() => setError('cleanup'));
        }} />
    </View>)}
    {cloudRecognitionEnabled && <RecognitionQuota cloud={cloud} busy={!!busy} />}
    {!sources.length && cloud.entries.length > 0 && <>
      <AppButton {...button} variant="tinted" label={copy('history')} accessibilityState={{ expanded: historyOpen }}
        onPress={() => setHistoryOpen(open => !open)} />
      {historyOpen && cloud.entries.map(entry => {
        const title = entry.draft.name?.trim() || entry.draft.lessons[0]?.subject || t('common.default_schedule', lang);
        const time = clock.dateTime(entry.at, getLocale(lang));
        return <View style={styles.line} key={entry.requestId}>
          <View style={{ flex: 1 }}>
            <AppButton {...button} label={title} disabled={!!busy} onPress={() => restore(entry)} />
            <Text style={secondary}>{time}</Text>
          </View>
          <IconButton icon={Trash} themeColors={colors} iconColor={colors.dangerColor} disabled={!!busy}
            accessibilityLabel={copy('history_remove', { title, time })} onPress={() => remove(entry)} />
        </View>;
      })}
    </>}
    {cloudRecognitionEnabled ? <View style={[styles.disclosure, { backgroundColor: colors.backgroundColor2 }]}>
      <Text style={{ color: colors.textColor, lineHeight: 21 }}>{copy('disclosure')}</Text>
      <Text style={secondary}>{copy('sensitive')}</Text>
      <Text style={secondary}>{copy('retention')}</Text>
      <Text style={secondary}>{copy('history_hint')}</Text>
      <Text accessibilityRole="link" style={{ color: colors.accentTextColor }}
        onPress={() => Linking.openURL(getLegalDocumentBrowserUrl('privacy', lang)).catch(() => setError('unavailable'))}>
        {t('settings.about_screen.privacy_policy', lang)}
      </Text>
    </View> : localRecognitionEnabled ? <View style={[styles.disclosure, { backgroundColor: colors.backgroundColor2 }]}>
      <Text style={{ color: colors.textColor, lineHeight: 21 }}>{copy('local_notice')}</Text>
    </View> : __DEV__ && <View style={[styles.disclosure, { backgroundColor: colors.backgroundColor2 }]}>
      <Text style={{ color: colors.accentTextColor, fontWeight: '600' }}>{copy('demo')}</Text>
      <Text style={{ color: colors.textColor, lineHeight: 21 }}>{copy('dev_notice')}</Text>
      <AppButton {...button} variant="primary" label={copy(draft ? 'back_review' : 'open_example')}
        onPress={draft ? resumeDraft : () => {
          const { recognitionExample } = require('../../../config/development/recognitionExample');
          openDraft(recognitionExample(lang), null);
        }} />
    </View>}
    {!exampleOnly && !!sources.length && <>
      {!adult && <AiAgeConfirmation age={age} colors={colors} lang={lang} disabled={!!busy} />}
      {cloudRecognitionEnabled && (!cloud.exhausted || cloud.canRecover) && <Text style={secondary}>{copy('consent')}</Text>}
      {cloudRecognitionEnabled && <AppButton {...button} size="lg" variant="primary" loading={busy === 'scan'}
        disabled={!!busy || !canRecognize}
        label={copy(reuseOnly ? 'check_cache' : requestId || cloud.canRecover ? 'send_again' : 'send')} onPress={recognize} />}
      {localRecognitionEnabled && <AppButton {...button} size="lg" variant={cloudRecognitionEnabled && !cloud.exhausted ? 'secondary' : 'primary'}
        loading={busy === 'local'} disabled={!!busy || !adult} label={copy('scan_local')} onPress={readLocal} />}
      {(busy === 'scan' || busy === 'local') && <Text accessibilityLiveRegion="polite" style={secondary}>{copy('scanning')}</Text>}
    </>}
    {notice}
    {!exampleOnly && draft && <AppButton {...button} variant="ghost" label={copy('back_review')} onPress={resumeDraft} />}
    {!!sources.length && canAdd && sourcePicker}
  </View>;
}

const styles = StyleSheet.create({
  stack: { gap: 12 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  fileName: { flex: 1, fontSize: 15, lineHeight: 21 },
  disclosure: { borderRadius: 16, padding: 14, gap: 8 },
  thumb: { width: 72, height: 72, borderRadius: 8 },
});
