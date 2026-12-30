import { useAppDialog } from '../../../../context/AppDialogContext';
import { orbitEnabled } from '../../../../config/storeEdition.cjs';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import {
  ArrowClockwise, ArrowsLeftRight, ArrowUpRight, CalendarBlank, CalendarPlus, CheckCircle, CheckSquare, Clock, Files, Flag, Gear,
  ClockCounterClockwise, Gradient, Image, PaintBrush, Palette, PencilSimple, Sparkle, SquaresFour, Trash, X,
} from 'phosphor-react-native';
import CalendarSheet from '../../../../components/CalendarSheet/CalendarSheet';
import AiAgeConfirmation from '../../../../components/privacy/AiAgeConfirmation';
import AppButton from '../../../../components/ui/AppButton';
import AppTextInput from '../../../../components/ui/AppTextInput';
import IconButton from '../../../../components/ui/IconButton';
import SettingsSelectionRow from '../../../../components/ui/SettingsKit/SettingsSelectionRow';
import SettingsGroup from '../../../../components/ui/SettingsKit/SettingsGroup';
import SettingsRow from '../../../../components/ui/SettingsKit/SettingsRow';
import { showScheduleRecognition } from '../../../../config/scheduleRecognition';
import { PRESSED_OPACITY, RADIUS, SPACE, TYPE } from '../../../../config/uiTokens';
import { useScheduleActions, useScheduleData, useScheduleSync } from '../../../../context/ScheduleProvider';
import { useTimeFormat } from '../../../../context/TimeFormatContext';
import useAiQuota from '../../../../hooks/useAiQuota';
import useGuestSignIn from '../../../../hooks/useGuestSignIn';
import useTaskActions from '../../../../hooks/useTaskActions';
import SettingsScreenLayout from '../../../../layouts/SettingsScreenLayout';
import { usesNativeTabBar } from '../../../../navigation/navigationMetrics';
import {
  assistantQuota, MAX_COMMAND_LENGTH, parseDemoLines, premiumSandboxEnabled, taskAssistantEnabled,
} from '../../../../services/taskAssistantService';
import { deviceVoiceLocale, hasDictation, supportsNativeAssistantHold, voiceLocales } from '../../../../services/assistantDictation';
import { DEFAULT_PREMIUM_PERCENT, GUEST_AI_OWNER, remainingPercent } from '../../../../services/aiQuota';
import { aiFailureCode } from '../../../../services/aiDiagnostics';
import { recordLog } from '../../../../utils/appLog';
import {
  assistantSchedules, assistantSubjectNames, getChangedClassRef, isClassChange, isPatternCommand, isSubjectChange,
  liveAssistantEdit, needsPatternDetails, reviewClassDrafts, suggestTaskClass,
} from '../../../../utils/assistantClasses';
import {
  describeAssistantSchedules, finishAssistantReview, liveAssistantOperations, resumeAssistantFiles, sameChatSchedules, sameSelection,
} from '../../../../utils/assistantConversation';
import { canImportSchedule, fileReference, MAX_ASSISTANT_FILES } from '../../../../utils/assistantFiles';
import { triggerHaptic } from '../../../../utils/haptics';
import { getLocale, normalizeLanguage, t } from '../../../../utils/i18n';
import { formatDurationLabel, getScheduleDisplayName } from '../../../../utils/scheduleDisplay';
import { getLiveEditErrorKey } from '../../../../utils/liveScheduleData';
import { normalizeScheduleDate, normalizeScheduleRepeat } from '../../../../utils/scheduleTime';
import { createTaskDraftResolver } from '../../../../utils/taskDraftLinking';
import { buildTaskBatch, describeTaskUpdate, reviewTaskDrafts } from '../../../../utils/taskDraftReview';
import { createTaskDateRef, formatOccurrenceDayLabel, getLocalISODate } from '../../../../utils/taskLessonLinking';
import { useAccountAccess } from '../../AccountAccessContext';
import { classAppearance } from './AssistantClassIcon';
import ClassChangeDraft from './ClassChangeDraft';
import DraftClass from './DraftClass';
import { DraftEstimate, DraftSwitch, DraftTarget } from './DraftOptions';
import { AttachClassDraft, FileChips, UnsortedFile } from './FileDrafts';
import AssistantConversation, { AssistantHistory } from './AssistantConversation';
import AssistantInput from './AssistantInput';
import AssistantMark from './AssistantMark';
import AssistantReport from './AssistantReport';
import useAssistantSession from './useAssistantSession';
import {
  assistantDeliveryExpired, closeAssistantRequest, fileDraft, moveAssistantDraft, releaseAssistantFiles, reopenAssistantReply,
  retryAssistantRequest, sendAssistantMessage, updateRequestChat,
} from '../../../../services/taskAssistantQueue';
import { CHAT_PERMISSION, MAX_REVIEW_DRAFTS, switchAssistantChat } from '../../../../services/taskAssistantStorage';
import { canApplyAssistantChange } from '../../../../../shared/livePermissions.cjs';
import { MAX_ATTACHMENTS_PER_ENTITY } from '../../../../../shared/attachmentLimits.cjs';
import { DIALOGUE_CONSENT, containsContact, TASK_ASSISTANT_CONSENT } from '../../../../../shared/taskAssistantContract.cjs';

function savedChanges(plan, rows, tasks, edits, fileNames) {
  const classes = plan.rows.flatMap(row => {
    if (row.operation === 'attachToClass') {
      return [{ operation: row.operation, text: row.subject.name, files: fileNames(row.files),
        appearance: classAppearance(row.subject, plan.next) }];
    }
    if (row.operation === 'renameClass') {
      return [{ operation: row.operation, text: row.newName.trim(), previousText: row.subject.name,
        appearance: classAppearance(row.subject, plan.next) }];
    }
    if (row.operation === 'styleClasses') {
      return row.styles.filter(style => style.subject && style.enabled !== false).map(style => ({
        operation: row.operation, text: style.subject.name,
        appearance: classAppearance(plan.next.subjects.find(item => item.id === style.subject.id), plan.next),
      }));
    }
    return [{
      operation: row.operation, text: row.createSubject ? row.newName.trim() : row.subject.name,
      date: row.date, start: row.start, end: row.end, week: row.week, scope: row.scope,
      cycle: row.scope === 'regular' && row.operation !== 'addClass' && normalizeScheduleRepeat(plan.next.repeat) > 1,
      appearance: classAppearance(row.createSubject ? { id: row.id } : row.subject, plan.next),
      room: row.operation === 'addClass' || row.operation === 'changeRoom' ? row.room?.trim() : undefined,
      ...(row.operation === 'changeRoom' && { previousRoom: row.target.lessonData.room ?? row.subject.room }),
      before: row.target && { date: getLocalISODate(row.target.date), start: row.target.timeInfo.start, end: row.target.timeInfo.end },
    }];
  });
  const assignments = rows.map(row => {
    const created = row.operation === 'create';
    const task = created ? tasks.find(item => item.id === row.id) : edits.find(item => item.id === row.targetId);
    const ref = created ? task.lessonRef : (task.fields || row.original).lessonRef;
    const original = row.original?.lessonRef;
    const subject = plan.next.subjects?.find(item => item.id === ref?.subjectId);
    return {
      operation: row.operation, text: task.text, previousText: row.original?.text,
      ...(row.operation === 'updateTask' && { changes: task.changes }),
      date: ref?.date, start: ref?.start, end: ref?.end,
      subject: subject?.name, appearance: classAppearance(subject, plan.next),
      before: original && { date: original.date, start: original.start, end: original.end },
      ...(row.files?.length && { files: fileNames(row.files) }),
    };
  });
  return [...classes, ...assignments];
}

// Files an existing task would exceed its limit with stop the save.
const tooManyFiles = row => row.operation !== 'create' && row.files?.length > 0 && !row.blocked
  && (row.original.attachments?.length || 0) + row.files.length > MAX_ATTACHMENTS_PER_ENTITY;

const classDraft = item => isClassChange(item) || isSubjectChange(item) || item.operation === 'attachToClass';

function DraftReview({
  premium, schedules, destinationPicker, uid, requestId, drafts, aliases, onAlias, setDrafts, schedule, lang, themeColors, onSaved, onDiscard,
  files = [], unsorted = [], patternPrompt,
}) {
  const { addTasks } = useTaskActions({ isPremium: premium });
  const { editLiveClass } = useScheduleActions();
  const { isOnline } = useScheduleSync();
  const { canEditPremiumAppearance, global } = useScheduleData();
  const [now] = useState(() => new Date());
  const [confirmations, setConfirmations] = useState({});
  const plan = useMemo(() => reviewClassDrafts(schedule, drafts, { premiumAppearance: canEditPremiumAppearance, patternPrompt }),
    [schedule, drafts, canEditPremiumAppearance, patternPrompt]);
  const hasClasses = plan.rows.length > 0;
  const multiple = drafts.some(item => item.scheduleIds?.length > 1);
  const name = getScheduleDisplayName(schedule, lang);
  const resolve = useMemo(() => createTaskDraftResolver(plan.next, now, aliases), [plan.next, now, aliases]);
  const rows = useMemo(() => {
    const tasks = drafts.filter(item => !classDraft(item)).map(item => {
      if (!item.classDraft) return item;
      const added = plan.rows.find(row => row.taskId === item.id);
      const manualRef = added.blocked ? null : getChangedClassRef(plan, added);
      return { ...item, added, manualRef, date: added.date, dateIsDefault: false };
    });
    return reviewTaskDrafts(tasks, plan.next.tasks || [], resolve, confirmations);
  }, [drafts, resolve, plan, confirmations]);
  const hasEdits = hasClasses || rows.some(row => row.operation !== 'create');
  const shared = schedule.liveCode && hasClasses;
  const forbidden = shared && (rows.length > 0 || plan.rows.some(row => !canApplyAssistantChange(schedule, row.operation)));
  const blocked = forbidden || (shared && !isOnline) || plan.rows.some(row => row.blocked) || rows.some(tooManyFiles)
    || rows.some(row => row.blocked || (!premium && row.changes?.difficulty) || (row.added && row.link.fields.lessonRef.lessonIndex == null));
  const missing = useMemo(() => {
    if (!premium || blocked) return null;
    const drafts = rows.filter(row => row.operation === 'create' || row.operation === 'move')
      .map(row => row.operation === 'create' ? { ...row.link.fields, id: row.id, estimatedMinutes: row.estimatedMinutes }
        : { ...row.original, ...row.link.fields });
    if (!drafts.length) return null;
    const { forecastDrafts } = require('../../../../utils/weeklyPlanner');
    const { normalizeWeeklyPlan } = require('../../../../services/weeklyPlanStorage');
    let saved;
    if (global?.weeklyPlan) {
      try {
        saved = normalizeWeeklyPlan(global.weeklyPlan);
      } catch {
        return null;
      }
    }
    return forecastDrafts(schedules, saved, plan.next, drafts);
  }, [premium, blocked, rows, schedules, plan.next, global?.weeklyPlan]);
  const linked = rows.filter(row => row.operation !== 'updateTask' && row.link.fields.lessonRef.lessonIndex != null).length;
  const [classId, setClassId] = useState(null);
  const [dateId, setDateId] = useState(null);
  const [dateField, setDateField] = useState('date');
  const [failed, setFailed] = useState(null);
  const [saving, setSaving] = useState(false);
  const selected = drafts.find(item => item.id === dateId);
  const selectedTask = rows.find(item => item.id === dateId);
  const update = (id, change) => setDrafts(rows => rows.map(row => row.id === id ? { ...row, ...change } : row));
  const committed = useRef(null);
  const fileNames = ids => ids.map(id => files.find(file => file.id === id)?.name).filter(Boolean);
  const save = async () => {
    if (blocked || saving || drafts.some(item => committed.current?.has(item.id))) return;
    const time = Date.now();
    const batch = buildTaskBatch(plan.next, rows, time);
    const attach = (row, current = []) => row?.files?.length ? { attachments: [...current, ...row.files
      .filter(id => !current.some(item => item?.fileId === id)).map(id => fileReference(row.id, id, time))] } : {};
    const tasks = batch.tasks.map(task => ({ ...task, ...attach(rows.find(row => row.id === task.id)) }));
    const edits = batch.edits.map(edit => {
      const row = rows.find(item => item.operation !== 'create' && item.original.id === edit.id);
      return { ...edit, ...attach(row, row?.original.attachments) };
    });
    const kept = [...new Set([...rows, ...plan.rows.filter(row => row.operation === 'attachToClass')].flatMap(row => row.files || []))];
    const library = files.filter(file => kept.includes(file.id)).map(file => file.file);
    committed.current = new Set(drafts.map(item => item.id));
    if (shared) {
      setSaving(true);
      setFailed(null);
      try {
        const result = await editLiveClass(schedule, liveAssistantEdit(plan.rows));
        if (!result?.updated) throw new Error('invalid_class');
      } catch (error) {
        committed.current = null;
        setFailed(getLiveEditErrorKey(error));
        return;
      } finally {
        setSaving(false);
      }
    } else if (!addTasks(schedule.id, tasks, edits, hasClasses ? plan : undefined, library)) {
      committed.current = null;
      recordLog('error', 'AI assistant apply draft failed');
      return setFailed('tasks.errors.save_failed');
    }
    triggerHaptic('success');
    // Undo would leave the saved files without a task, so a batch with files cannot be undone here.
    const created = tasks.some(task => task.attachments) ? [] : tasks.map(({ id, updatedAt }) => ({ id, updatedAt }));
    onSaved({
      name, scheduleId: schedule.id, count: rows.length, linked, hasEdits, lessonRef: getChangedClassRef(plan),
      firstCreatedId: tasks[0]?.id,
      changes: savedChanges(plan, rows, tasks, edits, fileNames),
    }, created, kept);
  };
  const remove = id => drafts.length > 1 && <IconButton icon={Trash} themeColors={themeColors} color={themeColors.dangerColor}
    accessibilityLabel={t('task_assistant.remove', lang, { number: drafts.findIndex(item => item.id === id) + 1 })}
    onPress={() => setDrafts(items => items.filter(item => item.id !== id))} />;
  return <View style={styles.stack} pointerEvents={saving ? 'none' : 'auto'}>
    <AssistantReport {...{ uid, requestId, lang, themeColors }}>
      <Text accessibilityRole="header" style={[TYPE.subtitle, styles.date, { color: themeColors.textColor }]}>
        {t('task_assistant.review', lang, { name })}
      </Text>
    </AssistantReport>
    {!!schedule.liveCode && <Text style={[TYPE.caption, { color: themeColors.textColor2 }]}>
      {t(shared ? 'task_assistant.shared_changes' : 'task_assistant.private_tasks', lang)}
    </Text>}
    {plan.rows.filter(row => !row.taskId).map(row => {
      // Appearance previews load their artwork only when a reply asks for them.
      const SubjectDraft = isSubjectChange(row)
        && require('./SubjectChangeDraft')[row.operation === 'renameClass' ? 'RenameClassDraft' : 'StyleClassesDraft'];
      return <View key={row.id} style={[styles.card, { backgroundColor: themeColors.backgroundColor2 }]}>
        {destinationPicker(row.id)}
        {row.operation === 'attachToClass' ? <AttachClassDraft {...{ row, schedule, files, lang, themeColors }}
          remove={remove(row.id)} update={patch => patch.files?.length === 0
            ? setDrafts(items => items.filter(item => item.id !== row.id)) : update(row.id, patch)} />
          : SubjectDraft ? <SubjectDraft {...{ row, schedule, lang, themeColors }} remove={remove(row.id)} update={patch => update(row.id, patch)} />
          : <ClassChangeDraft {...{ row, schedule, lang, themeColors }} remove={remove(row.id)}
            pickDate={field => { setClassId(null); setDateField(field); setDateId(row.id); }} update={patch => update(row.id, patch)} />}
      </View>;
    })}
    {linked > 0 && <Text accessibilityLiveRegion="polite"
      style={[TYPE.body, { color: themeColors.textColor2 }]}>
      {t('task_assistant.linked', lang, { linked, total: rows.length })}
    </Text>}
    {rows.map((row, index) => {
      const { id, text, link } = row;
      if (row.operation === 'updateTask') {
        const warning = !premium && row.changes.difficulty ? t(orbitEnabled ? 'premium.orbit_only' : 'task_assistant.unsupported_change', lang)
          : row.unchanged && t('task_assistant.unchanged', lang);
        return <View key={id} style={[styles.card, { backgroundColor: themeColors.backgroundColor2 }]}>
          {destinationPicker(id)}
          <DraftTarget {...{ row, lang, themeColors, schedule }} update={change => update(id, change)} />
          <View style={styles.controls}>
            <Text style={[TYPE.label, styles.date, { color: themeColors.textColor }]}>
              {!orbitEnabled && row.changes.difficulty ? null : describeTaskUpdate(row.changes, lang)}
            </Text>
            {remove(id)}
          </View>
          {!!warning && <Text accessibilityLiveRegion="polite" style={[TYPE.caption, { color: themeColors.dangerColor }]}>
            {warning}
          </Text>}
        </View>;
      }
      return (
        <View key={id} style={[styles.card, { backgroundColor: themeColors.backgroundColor2 }]}>
          {destinationPicker(id)}
          {row.operation !== 'create' && <DraftTarget {...{ row, lang, themeColors, schedule }}
            update={change => update(id, change)} />}
          <AppTextInput value={text} multiline maxLength={10000} style={styles.draft}
            accessibilityLabel={t('task_assistant.item', lang, { number: index + 1 })}
            onChangeText={value => update(id, { text: value, subjectName: undefined, subjectMention: undefined })} />
          <FileChips ids={row.files} {...{ files, lang, themeColors }}
            onDetach={fileId => update(id, { files: row.files.filter(item => item !== fileId) })} />
          {tooManyFiles(row) && <Text style={[TYPE.body, { color: themeColors.dangerColor }]}>
            {t('task_assistant.too_many_files_item', lang)}
          </Text>}
          {unsorted.length > 0 && <View style={styles.destinations}>
            {unsorted.map(file => <AppButton key={file.id} themeColors={themeColors} variant="secondary" style={styles.choice}
              icon={Files} label={t('task_assistant.file_attach', lang, { name: file.name })}
              onPress={() => update(id, { files: [...(row.files || []), file.id] })} />)}
          </View>}
          {row.added ? <>
            <ClassChangeDraft row={row.added} {...{ schedule, lang, themeColors }} remove={remove(id)}
              pickDate={() => setDateId(id)}
              update={patch => update(id, { classDraft: { ...row.classDraft, ...patch } })} />
            <AppButton themeColors={themeColors} variant="ghost" label={t('task_assistant.cancel_linked_class', lang)}
              onPress={() => update(id, { classDraft: null })} />
          </> : <>
            {!schedule.liveCode && row.operation === 'create' && link.fields.lessonRef.lessonIndex == null
              && (classId === id || (!link.group && link.automatic && link.hint !== 'several_subjects') || link.hint === 'no_class' || !link.hasClasses)
              && <AppButton themeColors={themeColors} variant="tinted" label={t('task_assistant.create_linked_class', lang)}
                onPress={() => {
                  update(id, { classDraft: suggestTaskClass(plan.next, row, aliases, now, lang) });
                  setClassId(null);
                }} />}
            <View style={styles.controls}>
              <AppButton themeColors={themeColors} label={formatOccurrenceDayLabel(link.date, lang)}
                icon={CalendarBlank} variant="secondary" style={styles.date} onPress={() => { setClassId(null); setDateId(id); }} />
              {remove(id)}
            </View>
            {link.hasClasses && <DraftClass schedule={plan.next} {...{ link, now, lang, themeColors, onAlias }} expanded={classId === id}
              onToggle={() => setClassId(classId === id ? null : id)}
              onSubject={chosenSubjectId => update(id, { chosenSubjectId, relink: true })}
              onChoose={manualRef => {
                update(id, { manualRef, date: manualRef?.date || link.date, dateIsDefault: false, relink: true });
                setClassId(null);
              }} />}
            {!link.hasClasses && link.hint && <Text style={[TYPE.caption, { color: themeColors.textColor2 }]}>
              {t('task_assistant.' + link.hint, lang)}
            </Text>}
          </>}
          {row.operation === 'create' && <DraftEstimate {...{ row, lang, themeColors }} update={change => update(id, change)} />}
          {row.duplicateKey && <DraftSwitch themeColors={themeColors}
            label={t(row.operation === 'create' ? 'task_assistant.allow_duplicate' : 'task_assistant.keep_both', lang)}
            desc={t('task_assistant.duplicate', lang)} value={row.allowDuplicate}
            onValueChange={value => setConfirmations(previous => ({ ...previous, [id]: value ? row.duplicateKey : null }))} />}
        </View>
      );
    })}
    {shared && !isOnline && <Text accessibilityRole="alert" style={[TYPE.body, { color: themeColors.textColor2 }]}>
      {t('connectivity.offline', lang)}
    </Text>}
    {!!(forbidden || failed) && <Text accessibilityRole="alert" style={[TYPE.body, { color: themeColors.dangerColor }]}>
      {t(forbidden ? 'task_assistant.live_unavailable' : failed, lang)}
    </Text>}
    {missing != null && <Text style={[TYPE.caption, { color: themeColors.textColor2 }]}>
      {t(missing ? 'task_assistant.missing' : 'task_assistant.fits', lang, { time: formatDurationLabel(missing, lang) })}
    </Text>}
    <AppButton themeColors={themeColors} size="lg" fullWidth onPress={save} loading={saving}
      label={shared ? t('schedule.live_edit.save', lang) : multiple ? t('task_assistant.save_schedule', lang, { name })
        : t(hasEdits ? 'common.save' : 'task_assistant.add', lang, { count: drafts.length })} disabled={blocked} />
    <AppButton themeColors={themeColors} fullWidth variant="ghost" disabled={saving} onPress={onDiscard}
      label={multiple ? t('task_assistant.discard_schedule', lang, { name }) : t('common.discard', lang)} />
    <CalendarSheet visible={!!selected} onClose={() => setDateId(null)} customSchedule={schedule}
      currentDate={normalizeScheduleDate(selectedTask?.link.date || selected?.[dateField] || undefined)}
      onDateSelect={date => {
        if (selected?.classDraft) {
          update(dateId, { classDraft: { ...selected.classDraft, date: getLocalISODate(date) } });
          setDateId(null);
          return;
        }
        if (isClassChange(selected)) {
          update(dateId, { [dateField]: getLocalISODate(date),
            ...((dateField === 'fromDate' || selected.operation !== 'moveClass') && { targetKey: null }) });
          setDateId(null);
          return;
        }
        const manualRef = selected?.manualRef;
        update(dateId, { date: getLocalISODate(date), dateIsDefault: false, relink: true,
          manualRef: manualRef && createTaskDateRef(schedule.id, date, manualRef.subjectId) });
        setDateId(null);
      }} />
  </View>;
}

function RequestMeter({ quota, themeColors, lang, compact, offline, retry }) {
  if (!quota && retry) return <View style={styles.balance}>{retry}</View>;
  if (quota?.limit === null) {
    const label = t('recognition.unlimited_usage', lang);
    return <View style={compact ? styles.balance : styles.meter}>
      <Text accessibilityLabel={label} accessibilityLiveRegion="polite" numberOfLines={1} adjustsFontSizeToFit
        style={[TYPE.caption, styles.counter, { color: themeColors.accentTextColor }]}>
        {compact ? t('premium.compare_unlimited', lang) : label}
      </Text>
    </View>;
  }
  const remaining = remainingPercent(quota);
  const label = quota && t('task_assistant.remaining', lang, { percent: remaining });
  const color = !quota ? themeColors.textColor2 : remaining ? themeColors.accentTextColor : themeColors.dangerColor;
  const accessibility = quota ? {
    accessible: true, accessibilityRole: 'progressbar', accessibilityLabel: label, accessibilityLiveRegion: 'polite',
    accessibilityValue: { min: 0, max: 100, now: remaining, text: label },
  } : { importantForAccessibility: 'no-hide-descendants', accessibilityElementsHidden: true };
  return <View style={compact ? styles.balance : styles.meter} {...accessibility}>
    {compact && <Text numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.2}
      style={[styles.balanceTitle, { color: themeColors.textColor2 }]}>{t('common.left', lang)}</Text>}
    <Text numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={compact ? 1.2 : undefined}
      style={[TYPE.caption, styles.counter, { color }]}>
      {quota ? (compact ? remaining + '%' : label) : offline ? '—' : '…'}
    </Text>
    <View style={[compact ? styles.smallTrack : styles.track, quota && { backgroundColor: themeColors.borderColor }]}>
      {quota && <View style={[styles.level, { width: remaining + '%', backgroundColor: color }]} />}
    </View>
  </View>;
}

function SettingsChat({ title, menu, children, composer, scope, welcome, scrollRef, meter }) {
  return <SettingsScreenLayout scrollRef={scrollRef} title={title} rightButton={menu} contentContainerStyle={styles.content}>
    {scope && <SettingsRow {...scope} />}
    {meter}
    {welcome?.()}
    {children}
    {composer?.()}
  </SettingsScreenLayout>;
}

const SKILLS = [
  ['add_class', CalendarPlus], ['move_class', ArrowsLeftRight], ['change_time', Clock],
  ['task', CheckSquare], ['shift_class', Clock], ['change_room', CalendarBlank], ['update_task', Flag],
  ['finish_task', CheckSquare], ['reopen_task', ArrowClockwise], ['move_task', ArrowsLeftRight],
  ['style', PaintBrush], ['rename', PencilSimple], ['files', Files],
];

function Welcome({ copy, themeColors, canHoldTab, onChoose, firstVisit, space, agentState }) {
  const { height, width } = useWindowDimensions();
  const [offset, setOffset] = useState(0);
  const available = (space ?? height) - (firstVisit ? (width < 400 ? 220 : 155) : 0);
  if (available < 60) return null;
  const short = available < 390;
  const columns = width < 590 ? 1 : 2;
  // Each card needs about 64 points; show as many rows as fit and keep the rest for a taller screen.
  const rows = Math.floor((available - (short ? 96 : 210)) / 64);
  const count = Math.min(SKILLS.length, rows * columns);
  const showExamples = onChoose && count > 0;
  const examples = showExamples ? Array.from({ length: count }, (_, i) => SKILLS[(offset + i) % SKILLS.length]) : [];
  return <View style={[styles.fill, styles.welcome, short && styles.compact]}>
    {!short && <AssistantMark size={76} state={agentState} themeColors={themeColors} />}
    <Text accessibilityRole="header" style={[width < 360 ? TYPE.title : width < 520 ? styles.phoneTitle : TYPE.display,
      styles.center, { color: themeColors.textColor }]}>{copy('prompt')}</Text>
    {showExamples && <View style={styles.examples}>
      {examples.map(([key, Icon]) => {
        const example = copy('skills.' + key + '_example');
        return <Pressable key={key} onPress={() => onChoose(example)}
          accessibilityRole="button" accessibilityLabel={copy('skills.' + key)} accessibilityHint={example}
          style={({ hovered, pressed }) => [styles.example, { backgroundColor: themeColors.backgroundColor2,
            borderColor: hovered ? themeColors.accentColor : themeColors.borderColor, opacity: pressed ? PRESSED_OPACITY : 1 }]}>
          <Icon size={21} color={themeColors.accentTextColor} weight="duotone" />
          <View style={styles.exampleText}>
            <Text style={[TYPE.label, { color: themeColors.textColor }]}>{copy('skills.' + key)}</Text>
            <Text numberOfLines={2} style={[TYPE.caption, { color: themeColors.textColor2 }]}>{example}</Text>
          </View>
          <ArrowUpRight size={16} color={themeColors.textColor2} />
        </Pressable>;
      })}
    </View>}
    {showExamples && count < SKILLS.length && <AppButton variant="ghost" icon={ArrowClockwise} themeColors={themeColors}
      label={copy('skills.more')} onPress={() => setOffset((offset + count) % SKILLS.length)} />}
    {showExamples && !short && <Text style={[TYPE.caption, styles.center, { color: themeColors.textColor2 }]}>
      {[copy('skills.limits'), canHoldTab && copy('hold')].filter(Boolean).join(' ')}
    </Text>}
  </View>;
}

function DictationLanguage({ lang, themeColors, locale, disabled, onSelect }) {
  const [search, setSearch] = useState(null);
  const device = t('task_assistant.voice_device', lang, { locale: deviceVoiceLocale(lang) });
  const label = tag => tag ? t(`task_assistant.voice_locales.${tag}`, lang) : device;
  const select = tag => {
    setSearch(null);
    onSelect(tag);
  };
  const query = search?.trim().toLowerCase();
  return <>
    <SettingsRow themeColors={themeColors} label={t('task_assistant.voice_language', lang)}
      value={label(locale)} valuePosition="below" disabled={disabled} accessibilityState={{ expanded: search != null }}
      onPress={() => setSearch(search == null ? '' : null)} />
    {search != null && !disabled && <View style={styles.languages}>
      <Text style={[TYPE.caption, { color: themeColors.textColor2 }]}>{t('task_assistant.voice_support', lang)}</Text>
      <AppTextInput value={search} onChangeText={setSearch} autoCorrect={false} style={styles.search}
        accessibilityLabel={t('task_assistant.voice_search', lang)} placeholder={t('task_assistant.voice_search', lang)} />
      {[null, ...voiceLocales].filter(tag => !query || label(tag).toLowerCase().includes(query)
        || tag?.toLowerCase().includes(query)).map(tag => (
        <SettingsSelectionRow key={tag || 'device'} themeColors={themeColors} label={label(tag)}
          hint={tag} isSelected={locale === tag} onPress={() => select(tag)} />
      ))}
    </View>}
  </>;
}

const styleOptions = [['colors', Palette], ['gradients', Gradient], ['pictures', Image], ['patterns', SquaresFour]];

function StyleQuestion({ prompt, copy, themeColors, lang, empty, disabled, onChoose, onCustom, onCancel }) {
  const patterns = needsPatternDetails(prompt);
  const options = patterns ? [['pattern_auto', Sparkle]] : styleOptions;
  return <View style={styles.stack}>
    <Text style={[TYPE.body, styles.stylePrompt, { color: themeColors.textColor, backgroundColor: themeColors.accentSoft }]}>
      {prompt}
    </Text>
    <View style={[styles.card, { backgroundColor: themeColors.backgroundColor2 }]}>
      <View style={styles.controls}>
        <Text accessibilityLiveRegion="polite" style={[TYPE.subtitle, styles.date, { color: themeColors.textColor }]}>
          {copy(empty ? 'style_empty' : patterns ? 'style_pattern_question' : 'style_question')}
        </Text>
        <IconButton themeColors={themeColors} icon={X} accessibilityLabel={t('common.cancel', lang)} onPress={onCancel} />
      </View>
      {!empty && <View style={styles.destinations}>
        {options.map(([key, icon]) => {
          const label = copy('style_' + key);
          return <AppButton key={key} themeColors={themeColors} style={styles.choice} variant="tinted"
            icon={icon} label={label} disabled={disabled} onPress={() => onChoose(label)} />;
        })}
        <AppButton themeColors={themeColors} style={styles.choice} variant="secondary" icon={PencilSimple}
          label={copy('style_custom')} disabled={!onCustom} onPress={onCustom} />
      </View>}
      {!empty && <Text style={[TYPE.caption, { color: themeColors.textColor2 }]}>{copy(patterns ? 'style_pattern_hint' : 'style_hint')}</Text>}
    </View>
  </View>;
}

function AssistantForm({
  uid, schedule, schedules, lang, themeColors, isPremium, onShowPremium, onPlanWeek, onShowTasks, onShowClass,
  Layout, voiceRequest, onVoiceHandled, createRequest, onCreateHandled, canHoldTab, active, pinned, assistantPending, onOpenSchedule,
}) {
  const { isOnline } = useScheduleSync();
  const { adult, age, quotaRevision } = useAccountAccess();
  const guestConfirmedAt = uid === GUEST_AI_OWNER ? age.history?.[0]?.at : undefined;
  const dialog = useAppDialog();
  const clock = useTimeFormat();
  const { undoTaskBatch } = useTaskActions();
  const { quota, error: quotaError, refresh, loading, sandbox = premiumSandboxEnabled } = useAiQuota(assistantQuota, {
    owner: uid, isPremium, quotaRevision, enabled: active, isOnline, preload: Platform.OS === 'android',
  });
  const paused = quotaError === 'paused';
  const { session, change, sending, storageError, retryStorage } =
    useAssistantSession(uid, schedule, lang, adult && isOnline, schedules, guestConfirmedAt);
  const [choosingSchedules, setChoosingSchedules] = useState(false);
  const [reading, setReading] = useState(false);
  const [importing, setImporting] = useState(null);
  const [importFailed, setImportFailed] = useState(null);
  const importModal = useRef(null);
  const [showSettings, setShowSettings] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [input, setInput] = useState({ key: 0, autoFocus: false });
  const pendingPermission = useRef(null);
  useEffect(() => () => { pendingPermission.current = null; }, [active, adult, guestConfirmedAt, session?.chatId, showHistory]);
  useEffect(() => { if (voiceRequest) setShowHistory(false); }, [voiceRequest]);
  const inputRef = useRef(null);
  const scrollRef = useRef(null);
  const reviewPosition = useRef(null);
  const latest = session?.turns.at(-1);
  const stylePrompt = session?.stylePrompt;
  const reviewId = session?.requestId;
  const previousReview = useRef(null);
  const latestError = session?.queue.find(item => item.id === latest?.id)?.error;
  useEffect(() => {
    if (!scrollRef.current) return;
    // A restored chat can have newer questions below an unconfirmed change.
    const openReview = reviewId && previousReview.current !== reviewId
      && (previousReview.current || latest?.id === reviewId);
    const frame = requestAnimationFrame(() => {
      previousReview.current = reviewId;
      if (showHistory || showSettings || choosingSchedules || (!latest && !stylePrompt)) scrollRef.current?.scrollTo({ y: 0, animated: false });
      else if (stylePrompt) scrollRef.current?.scrollToEnd({ animated: false });
      else if (openReview && reviewPosition.current?.id === reviewId) {
        scrollRef.current?.scrollTo({ y: reviewPosition.current.y, animated: false });
      } else scrollRef.current?.scrollToEnd({ animated: false });
    });
    return () => cancelAnimationFrame(frame);
  }, [showHistory, showSettings, choosingSchedules, latest, reviewId, latestError, stylePrompt]);

  const [undoFailed, setUndoFailed] = useState(false);
  const openChat = useCallback((chat, initialText = '') => {
    if (chat?.chatId !== session?.chatId) {
      change(current => {
        if (initialText && current.chatId !== session.chatId) return { text: initialText };
        const next = switchAssistantChat(current, chat);
        return initialText ? { ...next, text: initialText } : next;
      });
      setUndoFailed(false);
      setImportFailed(null);
      setReading(false);
    }
    // Keep the same focused input when typing the first character from history.
    if (!initialText) setInput(({ key }) => ({ key: key + 1, autoFocus: !chat }));
    setShowHistory(false);
    setShowSettings(false);
    setChoosingSchedules(false);
  }, [change, session?.chatId]);
  const handledCreate = useRef(null);
  useEffect(() => {
    if (!createRequest || !session || handledCreate.current === createRequest) return;
    handledCreate.current = createRequest;
    onCreateHandled();
    if (!storageError) openChat();
  }, [createRequest, onCreateHandled, session, storageError, openChat]);
  const copy = (key, params) => t('task_assistant.' + key, lang, params);
  const secondary = [TYPE.caption, { color: themeColors.textColor2 }];

  const premium = isPremium === true;
  const groups = useMemo(() => schedules.map(entry => ({
    entry,
    items: session?.drafts?.filter(item => (item.scheduleId === undefined ? schedule.id : item.scheduleId) === entry.id),
    aliases: session?.aliases.filter(alias => (alias.scheduleId || schedule.id) === entry.id),
  })), [schedules, schedule.id, session?.drafts, session?.aliases]);

  const compactMeter = Layout !== SettingsChat;
  const quotaFailure = paused ? copy('paused')
    : quotaError && isOnline && (quotaError === 'app_check' ? copy('app_check') : t('recognition.quota_failed', lang));
  const refreshButton = <IconButton icon={ArrowClockwise} themeColors={themeColors} disabled={!isOnline}
    accessibilityLabel={t('recognition.refresh_quota', lang)} accessibilityHint={quotaFailure || undefined}
    tooltip={quotaFailure || undefined} loading={loading} onPress={refresh} />;
  const meter = <RequestMeter {...{ quota, themeColors, lang }} compact={compactMeter} offline={!isOnline}
    retry={compactMeter && !paused && quotaFailure && !showSettings && refreshButton} />;
  const queue = session?.queue.filter(item => (item.chatId ?? 'legacy') === session.chatId);
  const chatSending = queue?.some(item => item.id === sending) ? sending : null;
  const otherPending = schedules.filter(entry => entry.id !== schedule.id && assistantPending?.[entry.id] > 0);
  const pending = otherPending.length > 0 || session?.chats.some(chat => chat.drafts || chat.unreadQuestion)
    || session?.queue.some(item => item.error && !item.retryAt && !queue.includes(item));
  const selection = session?.selectedIds ? schedules.filter(entry => session.selectedIds.includes(entry.id)) : [];
  const automatic = !pinned && !selection.length;
  const selected = selection.length ? selection : [schedule];
  const availableIds = selected.map(entry => entry.id);
  const personalIds = selected.filter(entry => !entry.liveCode).map(entry => entry.id);
  const names = entries => entries.map(entry => getScheduleDisplayName(entry, lang)).join(' · ');
  const scheduleNames = ids => names(schedules.filter(item => ids.includes(item.id)));
  const canChoose = schedules.length > 1 || choosingSchedules;
  const scope = {
    themeColors, icon: CalendarBlank, label: t('common.schedule', lang), value: names(selected),
    showCaret: canChoose, disabled: !session, accessibilityState: { expanded: choosingSchedules },
    onPress: canChoose ? () => { setShowSettings(false); setChoosingSchedules(!choosingSchedules); } : undefined,
  };
  const live = sandbox && session?.devLive;
  const demo = sandbox && !live;
  const menuProps = {
    themeColors, disabled: !session, icon: showSettings ? X : Gear,
    accessibilityLabel: copy('chat_settings'), accessibilityState: { expanded: showSettings }, 'aria-expanded': showSettings,
    onPress: () => { setChoosingSchedules(false); setShowSettings(!showSettings); },
  };
  const modeLabel = sandbox ? copy(demo ? 'demo_mode' : 'live_mode') : undefined;
  const settingsButton = sandbox && !compactMeter
    ? <AppButton {...menuProps} variant="tinted" label={modeLabel} />
    : <IconButton {...menuProps} tooltip={modeLabel} accessibilityHint={modeLabel} />;
  const historyLabel = copy('history');
  const toggleHistory = () => {
    setShowSettings(false);
    setChoosingSchedules(false);
    setInput(({ key }) => ({ key: key + 1, autoFocus: false }));
    setShowHistory(!showHistory);
  };
  const menu = <View style={[styles.chatMenu, !compactMeter && styles.settingsMenu]}>
    <View>
      <IconButton themeColors={themeColors} icon={showHistory ? X : ClockCounterClockwise}
        accessibilityLabel={showHistory ? t('common.close', lang) : historyLabel} tooltip={historyLabel}
        accessibilityHint={pending ? copy('chat_pending') : undefined} disabled={!session || reading === 'reading' || !!importing || storageError}
        accessibilityState={{ expanded: showHistory }} onPress={toggleHistory} />
      {pending && !showHistory && <View pointerEvents="none" style={[styles.pending, { backgroundColor: themeColors.accentColor }]} />}
    </View>
    {!showHistory && settingsButton}
  </View>;
  if (!session) return <Layout title={copy('title')} scope={scope} meter={meter} menu={menu} />;
  const { text, drafts, aliases, requestId, batch, transcript, turns } = session;
  const patternPrompts = drafts?.filter(draft => draft.operation === 'styleClasses').length === 1
    ? session.prompts?.filter(isPatternCommand) : null;
  const attached = session.attached || [];
  const reviewFiles = session.files || [];
  const mode = sandbox ? (live ? 'live' : 'demo') : undefined;
  const unlimited = quota?.limit === null;
  const exhausted = quota && !unlimited && quota.used >= quota.limit;
  const premiumQuota = isPremium ?? (quota?.limits && quota.limit === quota.limits.premium);
  const largerQuota = quota?.limits ? quota.limits.premium > quota.limits.free
    : (quota?.premiumPercent ?? DEFAULT_PREMIUM_PERCENT) > 100;
  const quotaTime = value => clock.dateTime(value, getLocale(lang));
  const validate = value => {
    if (!value.trim()) return null;
    if (value.length > MAX_COMMAND_LENGTH) return 'shorten';
    if (containsContact(value)) return 'contacts';
    if (!demo) return null;
    const lines = parseDemoLines(value);
    return lines === null ? 'demo_limit' : lines.length ? null : 'empty';
  };
  const selectedSubjects = () => assistantSubjectNames(selected).filter(name => !containsContact(name));
  const emptyStyle = !!stylePrompt && !selectedSubjects().length;
  const command = value => stylePrompt ? stylePrompt + '\n' + value.trim() : value.trim();
  const inputError = validate(command(transcript ?? text));
  const sendLabel = copy(demo ? 'demo_send' : 'send');
  const voiceLocale = voiceLocales.includes(session.voiceLocale) ? session.voiceLocale : null;
  const voiceConsent = demo ? TASK_ASSISTANT_CONSENT : DIALOGUE_CONSENT;
  const permission = demo ? TASK_ASSISTANT_CONSENT : CHAT_PERMISSION;
  const currentPermission = uid !== GUEST_AI_OWNER
    || (Number.isSafeInteger(guestConfirmedAt) && session.guestPermissionAt === guestConfirmedAt);
  const renewPermission = currentPermission ? undefined
    : { guestPermissionAt: guestConfirmedAt, introduced: null, voiceIntro: null, voiceNotice: false };
  const introduced = currentPermission && session.introduced === permission;
  const quickVoice = !paused && currentPermission && (demo || introduced) && session.voiceIntro === voiceConsent && adult && !storageError;
  const confirmPermission = async options => {
    if (!active || pendingPermission.current) return false;
    pendingPermission.current = options;
    const allowed = await dialog.confirm(options);
    if (pendingPermission.current !== options) return false;
    pendingPermission.current = null;
    return allowed;
  };
  const confirmVoice = async () => {
    const allowed = await confirmPermission({
      title: copy('voice_title'), message: copy('voice_notice'), confirmLabel: copy('voice'),
    });
    if (allowed) change({ ...renewPermission, voiceNotice: true });
    return allowed;
  };
  const confirmSend = (scope = uid === GUEST_AI_OWNER ? 'permission_guest' : 'permission_scope') => confirmPermission({
    title: copy('permission_title'), message: copy('consent') + '\n\n' + copy(scope),
    confirmLabel: copy('agree_send'),
  });
  const onChange = value => {
    change({ text: value });
    setUndoFailed(false);
  };
  const submit = (value, source = 'text', confirmed = false) => {
    const voice = source === 'voice';
    const repeat = source === 'repeat';
    const preset = source === 'preset';
    const files = repeat || demo ? [] : attached;
    const message = repeat ? value.trim() : command(value);
    if (paused || !adult || !(value.trim() || files.length) || validate(message) || storageError) return false;
    if (emptyStyle) return false;
    const ask = demo && !files.length && !attached.length && (!stylePrompt || !needsPatternDetails(stylePrompt))
      && needsPatternDetails(message);
    if (!ask && !demo && !introduced && !confirmed) {
      confirmSend().then(allowed => {
        if (allowed) submit(value, source, true);
      });
      return false;
    }
    change(current => {
      if (current.chatId !== session.chatId || current.stylePrompt !== stylePrompt
        || !sameSelection(current.selectedIds, session.selectedIds) || (!repeat && current.attached !== session.attached)
        || (preset && (current.text || current.turns.at(-1)?.id !== latest?.id))) return {};
      if (!repeat && !preset && (voice ? current.transcript !== transcript : current.text !== value)) return {};
      const clear = repeat ? {} : voice ? { transcript: null, voiceIntro: voiceConsent } : { text: '' };
      if (ask) return { ...clear, stylePrompt: message };
      const subjects = selectedSubjects();
      const destinations = !demo && describeAssistantSchedules(selected, subjects, entry => getScheduleDisplayName(entry, lang));
      // A large selection stays on the device, including the permissions the user approved.
      const liveGrants = !demo && !destinations ? selected.map(entry => entry.liveCode ? liveAssistantOperations(entry) : null) : undefined;
      return {
        ...renewPermission,
        ...sendAssistantMessage(current, message, mode, automatic ? undefined : availableIds, normalizeLanguage(lang), repeat,
          subjects, files.length ? files : undefined, { schedules: destinations || undefined, liveGrants, guestConfirmedAt }),
        introduced: permission,
        ...clear, stylePrompt: null,
        ...(files.length && { attached: [] }),
      };
    });
    setShowSettings(false);
    setChoosingSchedules(false);
    return true;
  };
  const finish = (items, result, created, kept, imported) => change(current => updateRequestChat(current, session,
    chat => finishAssistantReview(chat, requestId, items, result, created, kept, imported)));
  const unassigned = drafts?.filter(item => !groups.some(group => group.items.includes(item))) || [];
  const unsorted = reviewFiles.filter(file => !drafts?.some(item => item.files?.includes(file.id)));
  const releaseFile = (file, imported = false) => {
    finish([], null, null, [file.id], imported ? file.proposalIndex : undefined);
    releaseAssistantFiles([file]);
  };
  const placeFile = (operation, file) => {
    const destinations = operation === 'attachToClass' ? personalIds : availableIds;
    const target = destinations.includes(schedule.id) ? schedule.id : destinations[0];
    const group = groups.find(({ entry }) => entry.id === target);
    const draft = fileDraft(operation, file, group.entry, group.aliases, lang, destinations);
    change(current => {
      if (current.requestId !== requestId || !current.files?.includes(file) || current.drafts.length >= MAX_REVIEW_DRAFTS
        || current.drafts.some(item => item.files?.includes(file.id))) return {};
      return { drafts: [...current.drafts, draft] };
    });
  };
  const importFile = async file => {
    setImportFailed(null);
    try {
      const { toRecognitionSource } = require('../../../../services/assistantFileReader');
      setImporting({ file, sources: [await toRecognitionSource(file.file)] });
    } catch (error) {
      recordLog('error', 'AI assistant file import failed', { code: aiFailureCode(error) });
      setImportFailed(file.id);
    }
  };
  if (importing && !importModal.current) importModal.current = require('../../../../components/modals/ImportScheduleModal').default;
  const ImportModal = importModal.current;
  const moveDraft = (item, { entry, aliases }) => {
    const moved = { ...moveAssistantDraft(item, entry, aliases, lang), proposalIndex: item.proposalIndex };
    change({ drafts: drafts.map(draft => draft === item ? moved : draft) });
  };
  const destinationPicker = id => {
    const item = drafts.find(draft => draft.id === id);
    const permitted = entry => !entry.liveCode || !classDraft(item) || canApplyAssistantChange(entry, item.operation);
    const elsewhere = item.elsewhere && groups.filter(({ entry }) =>
      permitted(entry) && item.elsewhere.includes(entry.id) && entry.id !== item.scheduleId);
    if (elsewhere?.length && !unassigned.includes(item)) {
      return <View style={styles.elsewhere}>
        <Text style={[TYPE.body, { color: themeColors.textColor }]}>
          {copy('elsewhere', { name: scheduleNames(elsewhere.map(({ entry }) => entry.id)) })}
        </Text>
        <View style={styles.destinations}>
          {elsewhere.map(group => <AppButton key={group.entry.id} themeColors={themeColors} variant="tinted" style={styles.choice}
            icon={ArrowsLeftRight} label={copy('move_to_schedule', { name: getScheduleDisplayName(group.entry, lang) })}
            onPress={() => moveDraft(item, group)} />)}
        </View>
      </View>;
    }
    const selected = groups.find(({ entry }) => entry.id === item.scheduleId)?.entry;
    const forbidden = selected && !permitted(selected);
    if (!forbidden && !unassigned.includes(item) && !(item.scheduleIds?.length > 1)) return null;
    const allowed = groups.filter(({ entry }) => permitted(entry));
    const choices = allowed.filter(({ entry }) => item.scheduleIds?.includes(entry.id));
    return <View style={styles.destinations}>
      {(choices.length ? choices : allowed).map(group => {
        const active = group.entry.id === item.scheduleId;
        return <AppButton key={group.entry.id} themeColors={themeColors} label={getScheduleDisplayName(group.entry, lang)}
          style={styles.choice} variant={active ? 'tinted' : 'secondary'} icon={active ? CheckCircle : CalendarBlank}
          disabled={active} onPress={() => moveDraft(item, group)} />;
      })}
    </View>;
  };
  const insertPrompt = command => {
    onChange(command);
    setShowSettings(false);
    inputRef.current?.focus();
  };
  if (showHistory) {
    const composer = (maxHeight, background) => (
      <AssistantInput key={input.key} {...{ maxHeight, background, active, lang, themeColors, inputRef }}
        textOnly text="" onReading={setReading} onChange={value => { if (value) openChat(undefined, value); }} />
    );
    return <Layout title={historyLabel} menu={menu} scrollRef={scrollRef} composer={composer}>
      {!!otherPending.length && <SettingsGroup themeColors={themeColors}>
        {otherPending.map(entry => <SettingsRow key={entry.id} themeColors={themeColors} icon={CalendarBlank}
          label={getScheduleDisplayName(entry, lang)} value={String(assistantPending[entry.id])}
          accessibilityLabel={getScheduleDisplayName(entry, lang) + ', ' + copy('updates', { count: assistantPending[entry.id] })}
          desc={copy('chat_pending')} onPress={() => onOpenSchedule(entry.id)} />)}
      </SettingsGroup>}
      <AssistantHistory {...{ uid, session, lang, themeColors }} scheduleId={schedule.id} onOpen={openChat}
        showNewChat={Layout === SettingsChat} />
    </Layout>;
  }
  const notice = (storageError || !isOnline || inputError) && <>
    {storageError && <View style={styles.controls}>
      <Text accessibilityRole="alert" style={[TYPE.caption, styles.date, { color: themeColors.dangerColor }]}>
        {copy('storage_error')}
      </Text>
      <AppButton themeColors={themeColors} label={t('common.retry', lang)} variant="ghost" onPress={retryStorage} />
    </View>}
    {!isOnline && <Text style={secondary}>{copy('offline')}</Text>}
    {!!inputError && <Text accessibilityRole="alert" style={[TYPE.caption, { color: themeColors.dangerColor }]}>
      {copy(inputError)}
    </Text>}
  </>;
  const composer = (maxHeight, background) => (
    <AssistantInput key={input.key} autoFocus={input.autoFocus} {...{ maxHeight, background, notice, active }}
      {...{ voiceLocale, lang, themeColors, text, inputRef, onChange, transcript, voiceRequest, onVoiceHandled, canHoldTab, sendLabel }}
      voiceGroups={groups.filter(group => availableIds.includes(group.entry.id))}
      confirmVoice={currentPermission && session.voiceNotice ? undefined : confirmVoice}
      onReading={setReading} onTranscript={value => change({ transcript: value })}
      onVoice={quickVoice ? value => submit(value, 'voice') : undefined}
      files={attached} canAttach={!demo && !stylePrompt} onFiles={update => change(current =>
        current.chatId === session.chatId ? { attached: update(current.attached || []) } : {})}
      onSend={() => submit(text)} canSend={!paused && !emptyStyle && !!(text.trim() || (!demo && attached.length)) && adult && !reading
        && !inputError && !storageError}
      canSendVoice={!paused && !emptyStyle && adult && !storageError && !!transcript?.trim() && !inputError}
      onSendVoice={() => submit(transcript, 'voice')} />
  );
  const replyLanguage = (!demo && session.replyLanguage) || lang;
  const matchingQuestion = !demo && !paused && adult && !storageError && !reading && !stylePrompt
    && sameChatSchedules(latest?.scheduleIds, availableIds, schedule.id);
  const canAnswer = matchingQuestion && transcript == null;
  const resumeFiles = matchingQuestion && resumeAssistantFiles(session, latest?.id) ? () => change(current =>
    current.chatId === session.chatId && sameSelection(current.selectedIds, session.selectedIds)
      ? resumeAssistantFiles(current, latest.id) || {} : {}) : null;
  const empty = !turns.length && !stylePrompt;
  const retry = async id => {
    const request = queue.find(item => item.id === id);
    if (!request) return;
    const renew = assistantDeliveryExpired(request);
    const scope = renew ? 'permission_expired_retry' : request.error === 'guest_retry' ? 'permission_guest_retry' : null;
    if (scope && request.mode !== 'demo' && !(await confirmSend(scope))) return;
    return change(current => retryAssistantRequest(current, request, guestConfirmedAt, renew));
  };
  const review = id => change(({ requestId, drafts, prompts, files, reviews }) => ({
    files: null, ...reviews.find(item => item.requestId === id),
    reviews: reviews.map(item => item.requestId === id ? { requestId, drafts, prompts, ...(files && { files }) } : item),
  }));
  const undo = () => {
    const undone = undoTaskBatch(session.batchScheduleId || schedule.id, batch);
    if (!undone) recordLog('warn', 'AI assistant undo failed');
    setUndoFailed(!undone);
    change({
      batch: null, batchRequestId: null,
      turns: turns.map(turn => !undone || turn.id !== session.batchRequestId ? turn : {
        ...turn, results: turn.results.map(result => result.firstCreatedId === batch[0].id
          ? { ...result, undone: true } : result),
      }),
    });
  };
  const undoButton = batch && !drafts && <AppButton themeColors={themeColors} variant="ghost"
    label={copy('undo', { count: batch.length })} onPress={undo} />;
  const agentState = chatSending ? 'thinking'
    : reading || transcript != null || text.trim() || attached.length ? 'listening' : 'idle';
  const showConversation = !showSettings && !choosingSchedules && (!empty || !!batch || undoFailed || exhausted);
  const welcome = empty && adult && !showSettings && !choosingSchedules && !exhausted && !paused
    ? space => <Welcome {...{ copy, themeColors, canHoldTab, space, agentState }} firstVisit={!introduced}
      onChoose={!reading && transcript == null && !text ? insertPrompt : null} />
    : null;
  const scopeSummary = availableIds.length > 1 ? copy('schedule_count', { count: availableIds.length }) : null;
  // A balance refresh can reach zero while the current reply is still in transit.
  const quotaReached = !paused && !chatSending && !drafts && (quota ? exhausted : queue.some(item => item.error === 'exhausted'));
  return <Layout title={copy('title')} scope={scope} scopeSummary={scopeSummary} welcome={welcome}
    menu={menu} meter={meter} composer={composer} scrollRef={scrollRef} conversation={showConversation && !empty}>
    {!!quotaFailure && (paused || !compactMeter || showSettings) && <View style={styles.meter}>
      <Text accessibilityLiveRegion="polite" style={[secondary, styles.date]}>{quotaFailure}</Text>
      {!showSettings && refreshButton}
    </View>}
    {choosingSchedules && <SettingsGroup themeColors={themeColors}>
      {!pinned && <DraftSwitch themeColors={themeColors} label={copy('auto_schedule')}
        desc={copy('auto_schedule_hint', { name: getScheduleDisplayName(schedule, lang) })}
        disabled={reading === 'reading'} value={automatic}
        onValueChange={value => change({ selectedIds: value ? null : [schedule.id] })} />}
      {schedules.map(entry => {
        const checked = availableIds.includes(entry.id);
        return <DraftSwitch key={entry.id} themeColors={themeColors} label={getScheduleDisplayName(entry, lang)}
          value={checked} disabled={reading === 'reading' || (checked && availableIds.length === 1)}
          onValueChange={value => change({ selectedIds: value ? [...availableIds, entry.id]
            : availableIds.filter(id => id !== entry.id) })} />;
      })}
    </SettingsGroup>}
    {showSettings && <SettingsGroup themeColors={themeColors}>
      {sandbox && <DraftSwitch themeColors={themeColors} label={copy('live')} value={live}
        disabled={!!reading || transcript != null || !!stylePrompt} onValueChange={devLive => change({ devLive, voiceIntro: null, introduced: null })}
        desc={copy('live_cost')} />}
      <SettingsRow themeColors={themeColors} icon={Sparkle} showCaret={false}
        label={unlimited ? t('recognition.unlimited_usage', lang)
          : quota ? copy('remaining', { percent: remainingPercent(quota) }) : t('premium.quota', lang)}
        desc={!quota || unlimited ? undefined : [
          quota.resetAt ? t('recognition.quota_reset', lang, { time: quotaTime(quota.resetAt) }) : t('recognition.quota_window', lang),
          quota.bonusUntil && t('recognition.bonus_until', lang, { time: quotaTime(quota.bonusUntil) }),
          quota.giftUntil && t('premium.gift_active', lang, { time: quotaTime(quota.giftUntil) }),
        ].filter(Boolean).join('\n')}
        rightContent={refreshButton} />
      {hasDictation() && <DictationLanguage lang={lang} themeColors={themeColors} locale={voiceLocale}
        disabled={!!reading || transcript != null} onSelect={value => change({ voiceLocale: value, voiceIntro: null })} />}
      <SettingsRow themeColors={themeColors} label={historyLabel} desc={copy('history_hint')} onPress={toggleHistory}
        disabled={reading === 'reading' || storageError} />
      {queue.map(item => <SettingsRow key={item.id} themeColors={themeColors} label={item.messages.join('\n')}
        showCaret={false} desc={copy(item.error || (sending === item.id ? 'sending' : 'queued'))}
        rightContent={sending !== item.id && <IconButton icon={Trash} themeColors={themeColors}
          accessibilityLabel={copy('cancel_send')} onPress={() => {
            change(current => closeAssistantRequest(current, item,
              ['guest_retry', 'delivery_expired'].includes(item.error) ? 'cancelled' : item.error || 'cancelled'));
            releaseAssistantFiles(item.files);
          }} />} />)}
      {(!!text || transcript != null) && <SettingsRow themeColors={themeColors} label={copy('clear_text')} danger disabled={!!reading}
        onPress={() => { change({ text: '', transcript: null }); setReading(false); }} />}
      {currentPermission && session.voiceIntro && <SettingsRow themeColors={themeColors} disabled={!!reading} label={copy('review_voice')}
        onPress={() => change({ voiceIntro: null })} />}
      {aliases.map(alias => <SettingsRow key={JSON.stringify([alias.scheduleId, alias.name])} themeColors={themeColors} label={alias.name} showCaret={false}
        desc={schedules.find(entry => entry.id === (alias.scheduleId || schedule.id))?.subjects?.find(item => item.id === alias.subjectId)?.name}
        rightContent={<IconButton themeColors={themeColors} icon={Trash} color={themeColors.dangerColor}
          accessibilityLabel={copy('forget', { name: alias.name })}
          onPress={() => change({ aliases: aliases.filter(item => item !== alias) })} />} />)}
    </SettingsGroup>}
    <View style={showConversation ? styles.stack : styles.hidden}>
      <AssistantConversation key={session.chatId} sending={chatSending}
        {...{ uid, schedules, session, reviewPosition, undoButton, themeColors, onShowClass, onShowTasks, onPlanWeek, agentState }}
        lang={replyLanguage}
        visible={showConversation} scheduleId={schedule.id} scheduleNames={schedules.length > 1 ? scheduleNames : null}
        repeatLabel={copy(demo ? 'repeat_demo' : 'repeat')} validate={validate}
        onResumeFiles={resumeFiles}
        onChoice={canAnswer && !text && !resumeFiles ? value => submit(value, 'preset') : null}
        onCustom={canAnswer ? () => inputRef.current?.focus() : null}
        onAttach={canAnswer && attached.length < MAX_ASSISTANT_FILES ? () => inputRef.current?.showAttachments() : null}
        onRepeat={adult && !storageError && !reading && !stylePrompt ? value => submit(value, 'repeat') : null}
        onReopen={!storageError && !reading ? turn => change(current => reopenAssistantReply(current, turn)) : null}
        onRetry={adult && !paused && !storageError && isOnline && !sending ? retry : null} onReview={review}>
        {unassigned.map(item => <View key={item.id} style={[styles.card, { backgroundColor: themeColors.backgroundColor2 }]}>
          <Text style={[TYPE.body, { color: themeColors.textColor }]}>
            {item.operation === 'styleClasses' ? copy('style_classes') : item.operation === 'attachToClass' ? copy('attach_class') : item.text}
          </Text>
          <Text style={secondary}>{copy('choose_destination')}</Text>
          {destinationPicker(item.id)}
          <AppButton themeColors={themeColors} variant="ghost" label={t('common.discard', lang)}
            onPress={() => finish([item])} />
        </View>)}
        {unsorted.map(file => <UnsortedFile key={file.id} {...{ file, themeColors }} lang={replyLanguage}
          canPlace={drafts.length < MAX_REVIEW_DRAFTS}
          canImport={showScheduleRecognition && canImportSchedule(file)} importFailed={importFailed === file.id}
          onImport={() => importFile(file)} onTask={() => placeFile('create', file)}
          onClass={personalIds.length ? () => placeFile('attachToClass', file) : undefined} onDiscard={() => releaseFile(file)} />)}
        {drafts && groups.flatMap(({ entry, items, aliases: scopedAliases }) => {
          if (!items.length) return [];
          // Only the class review writes to the shared schedule. A personal task has a separate save.
          const sections = entry.liveCode ? [items.filter(classDraft), items.filter(item => !classDraft(item))] : [items];
          return sections.map((items, section) => items.length > 0 && <DraftReview premium={premium} schedules={schedules}
            key={requestId + ':' + entry.id + ':' + section} lang={replyLanguage}
            {...{ uid, themeColors, destinationPicker, unsorted }}
            requestId={turns.find(turn => turn.id === requestId)?.sourceId || requestId}
            schedule={entry} drafts={items} aliases={scopedAliases} files={reviewFiles}
            patternPrompt={patternPrompts?.length === 1 ? patternPrompts[0] : undefined}
            setDrafts={transform => change(current => ({ drafts: transform(current.drafts) }))}
            onDiscard={() => finish(items)}
            onAlias={alias => change({ aliases: [{ ...alias, scheduleId: entry.id }, ...aliases.filter(item =>
              (item.scheduleId || schedule.id) !== entry.id || item.name.toLowerCase() !== alias.name.toLowerCase())].slice(0, 100) })}
            onSaved={(summary, created, kept) => {
              setUndoFailed(false);
              finish(items, summary, created, kept);
            }} />);
        })}
      </AssistantConversation>
      {!!stylePrompt && <StyleQuestion prompt={stylePrompt} empty={emptyStyle} {...{ copy, themeColors, lang }}
        disabled={!adult || storageError || !!reading || transcript != null || !!text}
        onChoose={label => submit(label, 'preset')} onCustom={!reading ? () => inputRef.current?.focus() : null}
        onCancel={() => change({ stylePrompt: null })} />}
      {!session.batchRequestId && undoButton}
      {undoFailed && <Text accessibilityRole="alert" style={[TYPE.body, { color: themeColors.dangerColor }]}>{copy('undo_failed')}</Text>}
      {quotaReached && <View style={[styles.quota, { backgroundColor: themeColors.backgroundColor2 }]}>
        <View style={[styles.status, styles.quotaText]}>
          <Sparkle size={18} weight="fill" color={themeColors.accentTextColor} />
          <View style={styles.date}>
            <Text style={[TYPE.label, { color: themeColors.textColor }]}>{copy('exhausted')}</Text>
            {!!quota?.resetAt && <Text style={secondary}>
              {t('recognition.quota_reset', lang, { time: quotaTime(quota.resetAt) })}
            </Text>}
          </View>
        </View>
        {orbitEnabled && uid !== GUEST_AI_OWNER && !premiumQuota && largerQuota && <AppButton themeColors={themeColors}
          label={copy('premium')} variant="ghost" style={styles.quotaAction} onPress={onShowPremium} />}
      </View>}
    </View>
    {(showSettings || !introduced) && <View style={styles.disclosure}>
      {!introduced && <Text style={[secondary, styles.center]}>{copy(demo ? 'demo_consent' : 'consent')}</Text>}
      <AppButton themeColors={themeColors} variant="ghost" style={styles.privacyAction} label={copy('privacy_details')}
        onPress={() => dialog.alert({
          title: copy('privacy_title'),
          message: (demo ? [copy('demo_consent')] : [copy('data_details'), copy('file_details'),
            copy('delivery_details'), t('recognition.retention', lang)]).concat(copy('voice_notice')).join('\n\n'),
        })} />
    </View>}
    {!adult && <AiAgeConfirmation age={age} colors={themeColors} lang={lang} />}
    {ImportModal && <ImportModal visible={!!importing} initialRecognition initialSources={importing?.sources}
      onClose={() => setImporting(null)} onImported={() => releaseFile(importing.file, true)} />}
  </Layout>;
}

export default function TaskAssistant({ lang, themeColors, isPremium, onShowPremium, onPlanWeek, onShowTasks, onShowClass, scheduleId,
  Layout = SettingsChat, assistantPending, onOpenSchedule, voiceRequest, onVoiceHandled, createRequest, onCreateHandled }) {
  const { user, guest, schedule: current, schedules, global } = useScheduleData();
  const target = scheduleId ? schedules.find(item => item.id === scheduleId) : current;
  const startingWeek = global?.starting_week;
  const active = useMemo(() => assistantSchedules(schedules, startingWeek), [schedules, startingWeek]);
  const schedule = active.find(item => item.id === target?.id) ?? (!scheduleId ? active[0] : undefined);
  const signIn = useGuestSignIn();
  const focused = useIsFocused();
  const reason = !taskAssistantEnabled ? 'task_assistant.unavailable'
    : !guest && !user?.emailVerified ? 'task_assistant.sign_in'
    : !schedule && target?.liveCode ? 'share.live_copy_hint'
    : !schedule && scheduleId ? 'task_assistant.schedule_missing'
    : !schedule ? 'tasks.no_schedule_desc' : null;
  useEffect(() => {
    if (voiceRequest && (reason || !focused)) onVoiceHandled();
    if (createRequest && (reason || !focused)) onCreateHandled();
  }, [voiceRequest, createRequest, reason, focused, onVoiceHandled, onCreateHandled]);
  const nativeTabs = usesNativeTabBar(global);
  // The chat stays mounted while another screen is shown, so returning to it keeps the conversation, limits and scroll.
  const uid = guest ? GUEST_AI_OWNER : user?.uid;
  if (!reason) return <AssistantForm key={uid + ':' + schedule.id} uid={uid} schedules={active}
    pinned={!!scheduleId} assistantPending={assistantPending} onOpenSchedule={onOpenSchedule}
    canHoldTab={hasDictation() && (!nativeTabs || supportsNativeAssistantHold)} active={focused}
    voiceRequest={focused ? voiceRequest : undefined}
    createRequest={focused ? createRequest : undefined} onCreateHandled={onCreateHandled}
    {...{ schedule, lang, themeColors, isPremium, onShowPremium, onPlanWeek, onShowTasks, onShowClass, Layout, onVoiceHandled }} />;
  return <Layout title={t('task_assistant.title', lang)}>
    {reason && <View style={[styles.fill, styles.welcome, styles.gate]}>
      <AssistantMark size={76} themeColors={themeColors} />
      <Text style={[TYPE.body, styles.center, { color: themeColors.textColor }]}>{t(reason, lang)}</Text>
      {taskAssistantEnabled && guest && <>
        <AppButton themeColors={themeColors} fullWidth
          label={t('settings.menu.login.title', lang)} onPress={() => signIn()} />
        <View style={styles.abilities}>
          {SKILLS.map(([key, Icon]) => <View key={key} style={[styles.ability, { backgroundColor: themeColors.backgroundColor2 }]}>
            <Icon size={16} color={themeColors.accentTextColor} weight="duotone" />
            <Text style={[TYPE.caption, { color: themeColors.textColor2 }]}>{t('task_assistant.skills.' + key, lang)}</Text>
          </View>)}
        </View>
      </>}
    </View>}
  </Layout>;
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: SPACE.lg, gap: SPACE.md },
  stack: { gap: SPACE.md },
  languages: { gap: SPACE.sm, padding: SPACE.md },
  search: { ...TYPE.body, minHeight: 44 },
  hidden: { display: 'none' },
  card: { padding: SPACE.lg, gap: SPACE.sm, borderRadius: RADIUS.card },
  destinations: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACE.sm },
  elsewhere: { gap: SPACE.sm },
  controls: { flexDirection: 'row', gap: SPACE.sm, alignItems: 'center', justifyContent: 'space-between' },
  choice: { maxWidth: '100%' },
  stylePrompt: { alignSelf: 'flex-end', maxWidth: '88%', padding: SPACE.md, borderRadius: RADIUS.surface },
  date: { flexShrink: 1, minWidth: 0 },
  draft: { ...TYPE.body, minHeight: 44, textAlignVertical: 'top' },
  fill: { flexGrow: 1, justifyContent: 'center' },
  gate: { width: '100%', maxWidth: 400, alignSelf: 'center' },
  abilities: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: SPACE.sm },
  ability: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 32, paddingHorizontal: 10, borderRadius: RADIUS.pill },
  disclosure: { alignSelf: 'center', width: '100%', maxWidth: 580, gap: SPACE.xs },
  privacyAction: { alignSelf: 'center', maxWidth: '100%' },
  phoneTitle: { ...TYPE.display, fontSize: 22, lineHeight: 28 },
  center: { textAlign: 'center' },
  welcome: { alignItems: 'center', gap: SPACE.lg, paddingVertical: SPACE.md },
  compact: { gap: SPACE.md, paddingVertical: 0 },
  examples: { width: '100%', maxWidth: 580, flexDirection: 'row', flexWrap: 'wrap', gap: SPACE.sm },
  example: { flexGrow: 1, flexShrink: 1, flexBasis: 260, flexDirection: 'row', alignItems: 'center',
    padding: SPACE.md, gap: SPACE.md, borderRadius: RADIUS.card, borderWidth: StyleSheet.hairlineWidth },
  exampleText: { flex: 1, minWidth: 0 },
  chatMenu: { flexDirection: 'row', alignItems: 'center', flexShrink: 1 },
  settingsMenu: { maxWidth: '54%' },
  pending: { position: 'absolute', top: 4, right: 4, width: 8, height: 8, borderRadius: 4 },
  status: { flexDirection: 'row', gap: SPACE.sm, alignItems: 'flex-start' },
  meter: { flexDirection: 'row', alignItems: 'center', gap: SPACE.md, paddingHorizontal: SPACE.md, paddingBottom: SPACE.xs },
  balance: { width: 84, height: 44, paddingLeft: SPACE.md, paddingRight: SPACE.xs, alignItems: 'center', justifyContent: 'center' },
  balanceTitle: { fontSize: 11, lineHeight: 13 },
  counter: { flexShrink: 1, fontVariant: ['tabular-nums'] },
  smallTrack: { width: '100%', height: 3, borderRadius: RADIUS.pill, overflow: 'hidden' },
  track: { flex: 1, minWidth: 36, height: 4, borderRadius: RADIUS.pill, overflow: 'hidden' },
  level: { height: '100%', borderRadius: RADIUS.pill },
  quota: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', borderRadius: RADIUS.surface, padding: SPACE.md, gap: SPACE.xs },
  quotaText: { flexBasis: 296, flexGrow: 1, flexShrink: 1, maxWidth: '100%' },
  quotaAction: { flexGrow: 1, maxWidth: '100%', alignSelf: 'center' },
});
