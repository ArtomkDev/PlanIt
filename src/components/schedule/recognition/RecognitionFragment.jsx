import React, { useEffect, useRef, useState } from 'react';
import { Image, Text, View } from 'react-native';
import { Crop } from 'phosphor-react-native';
import { useScheduleData } from '../../../context/ScheduleProvider';
import { useAccountAccess } from '../../../pages/Settings/AccountAccessContext';
import useAppTheme from '../../../hooks/useAppTheme';
import { getLocale, t } from '../../../utils/i18n';
import { recognitionSuggestion } from '../../../utils/scheduleRecognition';
import { releaseSource, reportRecognition } from '../../../services/scheduleRecognitionService';
import AppButton from '../../ui/AppButton';
import MorphingLoader from '../../ui/MorphingLoader';
import AiAgeConfirmation from '../../privacy/AiAgeConfirmation';
import RecognitionCrop from './RecognitionCrop';
import RecognitionQuota from './RecognitionQuota';

export default function RecognitionFragment({ sources, value, onChange, cloud }) {
  const { lang, guest } = useScheduleData();
  const { colors } = useAppTheme();
  const copy = key => t('recognition.' + key, lang);
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(0);
  const [page, setPage] = useState(null);
  const [localJob, setLocalJob] = useState(null);
  const [crop, setCrop] = useState(null);
  const { adult, age } = useAccountAccess();
  const [response, setResponse] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const active = useRef(null);
  const input = sources[index] || sources[0];
  const source = input.photo ? input : page;
  const total = page?.pages || sources.length;
  const button = { themeColors: colors, disabled: busy, variant: 'secondary' };
  const cancel = () => {
    setOpen(false);
    setPage(null);
    setCrop(null);
    setResponse(null);
    setError(null);
  };

  useEffect(() => () => { active.current?.abort(); }, []);
  useEffect(() => () => { if (crop) Promise.allSettled([releaseSource(crop)]); }, [crop]);

  const run = async operation => {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError(null);
    const timer = setTimeout(() => controller.abort(new Error('timeout')), 125000);
    try {
      await operation(controller.signal);
    } catch (reason) {
      if (reason.message === 'paused') return;
      const known = ['limit', 'cache_miss', 'rejected', 'verification', 'size', 'invalid', 'not_schedule', 'unreadable'];
      setError(known.includes(reason.message) ? reason.message : 'unavailable');
    } finally {
      clearTimeout(timer);
      active.current = null;
      setBusy(false);
    }
  };

  const show = number => {
    setOpen(true);
    if (sources[0].photo) {
      setIndex(number);
      return;
    }
    run(async signal => {
      const { readLocalSchedule } = require('../../../services/recognition/localSchedule');
      const preview = await readLocalSchedule(sources, signal, setLocalJob, number + 1);
      if (signal.aborted) throw new Error('unavailable');
      setIndex(number);
      setPage(preview);
    });
  };
  const read = () => run(async signal => {
    if (!crop || !adult || (cloud.exhausted && !cloud.canReuse && !cloud.canRecover)) return;
    const result = await cloud.recognize([crop], { adult, consent: !cloud.canReuse, signal });
    if (signal.aborted) throw new Error('unavailable');
    setResponse(result);
  });
  const report = () => run(async signal => {
    await reportRecognition(response.requestId, guest, signal);
    setResponse({ ...response, reported: true });
  });

  if (!open) return <AppButton {...button} icon={Crop} label={copy('read_fragment')} onPress={() => show(0)} />;
  const patch = response && recognitionSuggestion(value, response.draft.lessons);
  const LocalReader = localJob && require('../../../services/recognition/localSchedule').LocalReader;
  return <View style={{ gap: 12 }}>
    {!!LocalReader && <LocalReader job={localJob} />}
    {busy && <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      {!crop && <MorphingLoader size={22} color={colors.textColor2} />}
      <Text accessibilityLiveRegion="polite" style={{ color: colors.textColor2 }}>{copy('scanning')}</Text>
    </View>}
    {error && !(error === 'limit' && cloud.exhausted)
      && <Text accessibilityRole="alert" style={{ color: colors.dangerColor }}>{copy(error)}</Text>}
    {!crop && !busy && source && <>
      {total > 1 && <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <AppButton {...button} disabled={!index} label={t('common.previous', lang)} onPress={() => show(index - 1)} />
        <Text style={{ color: colors.textColor }}>{index + 1} / {total}</Text>
        <AppButton {...button} disabled={index + 1 >= total} label={t('common.next', lang)} onPress={() => show(index + 1)} />
      </View>}
      <RecognitionCrop key={index} source={source} onDone={setCrop} onCancel={cancel} refine />
    </>}
    {crop && <Image source={{ uri: crop.uri }} resizeMode="contain" style={{ width: '100%', height: 160 }} />}
    {crop && <RecognitionQuota cloud={cloud} busy={busy} compact={!!response} />}
    {crop && !response && (!cloud.exhausted || cloud.canReuse || cloud.canRecover) && <>
      {!cloud.canReuse && <>
        <Text style={{ color: colors.textColor2 }}>{copy('disclosure')}</Text>
        <Text style={{ color: colors.textColor2 }}>{copy('retention')}</Text>
      </>}
      {!adult && <AiAgeConfirmation age={age} colors={colors} lang={lang} disabled={busy} />}
      {!cloud.canReuse && <Text style={{ color: colors.textColor2 }}>{copy('fragment_consent')}</Text>}
      <AppButton {...button} variant="primary" disabled={busy || !adult} loading={busy}
        label={copy(cloud.canReuse ? 'check_cache' : 'send_fragment')} onPress={read} />
    </>}
    {response && <>
      {response.reused && <Text style={{ color: colors.textColor2 }}>{copy('reused')}</Text>}
      <Text style={{ color: colors.textColor }}>{patch ? Object.entries(patch).map(([key, field]) =>
        key === 'day' ? new Date(2024, 0, field).toLocaleDateString(getLocale(lang), { weekday: 'long' }) : field).join(' · ')
        : copy('no_suggestion')}</Text>
      {patch && <AppButton {...button} variant="primary" label={copy('fill_empty')}
        onPress={() => { onChange(patch); cancel(); }} />}
      <AppButton {...button} variant="ghost" disabled={busy || response.reported} loading={busy}
        label={copy(response.reported ? 'reported' : 'report')} onPress={report} />
    </>}
    {(crop || !source) && <AppButton {...button} variant="ghost" label={t('common.cancel', lang)} onPress={cancel} />}
  </View>;
}
