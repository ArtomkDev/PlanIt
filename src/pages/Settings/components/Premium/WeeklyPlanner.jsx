import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Platform, StyleSheet, Text, View } from 'react-native';
import { CalendarCheck, CalendarDots, Minus, PushPin, SlidersHorizontal, Plus, Timer } from 'phosphor-react-native';
import AppButton from '../../../../components/ui/AppButton';
import AppSwitch from '../../../../components/ui/AppSwitch';
import IconButton from '../../../../components/ui/IconButton';
import MorphingLoader from '../../../../components/ui/MorphingLoader';
import SettingsGroup from '../../../../components/ui/SettingsKit/SettingsGroup';
import SettingsRow from '../../../../components/ui/SettingsKit/SettingsRow';
import { dateToTimeString } from '../../../../components/ui/TimeFieldPicker';
import { SPACE, TYPE } from '../../../../config/uiTokens';
import { useScheduleActions, useScheduleData } from '../../../../context/ScheduleProvider';
import { useAppDialog } from '../../../../context/AppDialogContext';
import { useTimeFormat } from '../../../../context/TimeFormatContext';
import { NOTIFICATION_TYPES } from '../../../../config/notificationTypes';
import useNotificationAccess from '../../../../hooks/useNotificationAccess';
import useTaskActions from '../../../../hooks/useTaskActions';
import SettingsScreenLayout from '../../../../layouts/SettingsScreenLayout';
import { loadWeeklyPlan, normalizeWeeklyPlan, saveWeeklyPlan } from '../../../../services/weeklyPlanStorage';
import { getLocale, t } from '../../../../utils/i18n';
import { hasScheduleDataChanged } from '../../../../utils/scheduleDataFingerprint';
import { formatDurationLabel, getScheduleDisplayName } from '../../../../utils/scheduleDisplay';
import { withStartingWeekFallback } from '../../../../utils/scheduleRecordMerge';
import { createDateAtTime, formatLocalDateKey } from '../../../../utils/scheduleTime';
import { formatOccurrenceDayLabel } from '../../../../utils/taskLessonLinking';
import { weeklyPlanCalendar } from '../../../../utils/weeklyPlanCalendar';
import { DailyHours, StudyDays, TimeRow, WeekSelector } from './PlannerAvailability';
import {
  buildWeeklyPlan, estimatedWorkMinutes, getPlanBlocksWithStatus, getPlannerTasks, getPlanProgress, getUnplannedTasks,
  getReservedPlanBlocks, movePlanBlock, plannerDates,
} from '../../../../utils/weeklyPlanner';

function DurationRow({ label, desc, minutes, min, max, step, onChange, lang, themeColors, skip }) {
  const duration = !minutes && skip ? t('common.skip', lang) : formatDurationLabel(minutes, lang);
  return <SettingsRow label={label} desc={desc} themeColors={themeColors} wrapRightContent
    rightContent={<View style={styles.stepper}>
      <IconButton icon={Minus} variant="tinted" themeColors={themeColors} disabled={minutes <= min}
        accessibilityLabel={t('weekly_planner.less', lang, { label, duration })}
        onPress={() => onChange(minutes - step)} />
      <Text style={[styles.duration, { color: themeColors.textColor }]}>{duration}</Text>
      <IconButton icon={Plus} variant="tinted" themeColors={themeColors} disabled={minutes >= max}
        accessibilityLabel={t('weekly_planner.more', lang, { label, duration })}
        onPress={() => onChange(minutes + step)} />
    </View>} />;
}

function taskDetails({ task, schedule }, lang, clock) {
  const { date, start } = task.lessonRef || {};
  const due = date && [formatOccurrenceDayLabel(date, lang), clock.time(start)].filter(Boolean).join(' ');
  return [getScheduleDisplayName(schedule, lang), due && t('weekly_planner.due', lang, { date: due })]
    .filter(Boolean).join(' · ');
}

function UnplannedTasks({ items, entries, lang, themeColors }) {
  const clock = useTimeFormat();
  if (!items.length) return null;
  return <SettingsGroup title={t('weekly_planner.unplanned', lang)} themeColors={themeColors}>
    {items.map(({ key, minutes }) => {
      const entry = entries.get(key);
      return <SettingsRow key={key} themeColors={themeColors} wrapRightContent
        label={entry.task.text || t('tasks.empty_text', lang)} desc={taskDetails(entry, lang, clock)}
        value={minutes == null ? t('weekly_planner.not_in_plan', lang) : formatDurationLabel(minutes, lang)} />;
    })}
  </SettingsGroup>;
}

function PlanDays({ blocks, entries, schedules, lang, themeColors, dailyLimit, onComplete, onEdit }) {
  const clock = useTimeFormat();
  const [, refreshClock] = useState(Date.now);
  const now = Date.now();
  const nextEnd = Math.min(...blocks.filter(block => block.end > now).map(block => block.end));
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') refreshClock(Date.now());
    });
    const timer = Number.isFinite(nextEnd)
      ? setTimeout(() => refreshClock(Date.now()), Math.min(nextEnd - Date.now() + 1, 2 ** 31 - 1))
      : null;
    return () => {
      clearTimeout(timer);
      subscription.remove();
    };
  }, [nextEnd]);

  const days = new Map();
  for (const block of getPlanBlocksWithStatus(schedules, blocks, entries, now)) {
    const key = formatLocalDateKey(block.start);
    if (!days.has(key)) days.set(key, []);
    days.get(key).push(block);
  }
  return Array.from(days, ([date, items]) => (
    <SettingsGroup key={date} title={formatOccurrenceDayLabel(date, lang)} themeColors={themeColors}>
      {items.reduce((sum, block) => sum + (block.end - block.start) / 60000, 0) >= dailyLimit &&
        <SettingsRow themeColors={themeColors} label={t('weekly_planner.overloaded', lang)} danger />}
      {items.map(({ key, start, end, status, pinned }) => {
        const entry = entries.get(key);
        const { task, schedule } = entry;
        const time = clock.range(dateToTimeString(new Date(start)), dateToTimeString(new Date(end)));
        const title = task.text || t('tasks.empty_text', lang);
        const details = taskDetails(entry, lang, clock);
        const desc = status ? `${details} · ${t(`weekly_planner.block_${status}`, lang)}` : details;
        return <SettingsRow key={key + start} themeColors={themeColors} icon={pinned ? PushPin : Timer} label={time}
          valuePosition="below" value={title} wrapRightContent
          rightContent={onComplete && <View style={styles.stepper}>
            {onEdit && <IconButton themeColors={themeColors} icon={SlidersHorizontal} variant="tinted"
              accessibilityLabel={t('weekly_planner.edit_block', lang, { task: title, time })}
              onPress={() => onEdit(blocks.find(item => item.key === key && item.start === start))} />}
            <AppButton themeColors={themeColors} variant="ghost"
            label={t('weekly_planner.complete', lang)} haptic="success"
            accessibilityLabel={t('weekly_planner.complete_named', lang, { task: title })}
            onPress={() => onComplete({ scheduleId: schedule.id, task })} />
          </View>}
          desc={desc} danger={status === 'class_conflict' || status === 'deadline_conflict'}
          iconColor={status === 'ended' ? themeColors.textColor2 : undefined} />;
      })}
    </SettingsGroup>
  ));
}

function PlanEditor({ userId, schedules, scheduleIds, saved, entries, lang, themeColors, isPremium, onSaved, onCancel, refreshAccess }) {
  const [error, setError] = useState(null);
  const [preview, setPreview] = useState(null);
  const [saving, setSaving] = useState(false);
  const [options, setOptions] = useState(() => ({
    start: '09:00', end: '20:00', daysOff: [], dailyLimit: 120, breakMinutes: 10,
    ...saved.options,
    weekStart: saved.options?.weekStart >= formatLocalDateKey() ? saved.options.weekStart : formatLocalDateKey(),
    auto: isPremium && (saved.options?.auto ?? true),
  }));
  const [durations, setDurations] = useState(saved.durations ?? {});
  const [includeAll, setIncludeAll] = useState(false);
  const clock = useTimeFormat();
  const copy = key => t(`weekly_planner.${key}`, lang);
  const controls = { themeColors, lang };
  const saveHint = isPremium ? (userId ? 'synced' : 'local') : (userId ? 'trial_online' : 'trial');
  const hintStyle = [styles.hint, { color: themeColors.textColor2 }];
  const validHours = options.start < options.end
    && [...Object.values(options.hours ?? {}), ...(options.busy ?? [])].every(item => item.start < item.end);
  const hasFilter = Array.isArray(scheduleIds) && scheduleIds.length > 0
    && schedules.some(item => !item.isDeleted && !scheduleIds.includes(item.id));
  const focused = hasFilter && !includeAll;
  const selected = Array.from(entries.values()).filter(entry => !focused || scheduleIds.includes(entry.schedule.id))
    .map(entry => ({ ...entry, minutes: durations[entry.key] ?? estimatedWorkMinutes(entry.task) }));
  const plan = () => {
    const now = Date.now();
    const dates = new Set(plannerDates(options.weekStart).map(formatLocalDateKey));
    const included = new Set(selected.filter(entry => entry.minutes > 0).map(entry => entry.key));
    const blocks = saved.blocks.filter(block => (block.pinned || block.done || included.has(block.key))
      && dates.has(formatLocalDateKey(block.start)));
    const reserved = getReservedPlanBlocks(schedules, blocks, entries, options, now);
    return buildWeeklyPlan(schedules, selected, options, now, reserved);
  };
  const closePreview = () => {
    setPreview(null);
    setError(null);
  };

  async function save() {
    const fresh = plan();
    if (JSON.stringify(fresh) !== JSON.stringify(preview)) {
      setPreview(fresh);
      setError('changed');
      return;
    }
    setSaving(true);
    try {
      onSaved(await saveWeeklyPlan(userId, preview.blocks, isPremium, {
        options: { ...options, auto: isPremium && options.auto },
        copies: saved.copies,
        usedFreePlan: saved.usedFreePlan,
        durations: Object.fromEntries(selected.map(({ key, minutes }) => [key, minutes])),
        scheduleIds: focused ? scheduleIds : null,
      }));
    } catch (error) {
      if (error.message === 'plan_used' || error.message === 'plan_unavailable') {
        setError(error.message);
        refreshAccess?.();
      } else setError('save_error');
    } finally {
      setSaving(false);
    }
  }

  if (preview) {
    const blocks = preview.blocks.filter(block => entries.has(block.key));
    const unplanned = preview.unplanned.filter(item => entries.has(item.key));
    return <SettingsScreenLayout contentContainerStyle={styles.content} key="preview" title={copy('title')}>
      {blocks.length > 0 && <PlanDays {...controls} blocks={blocks} entries={entries} schedules={schedules} dailyLimit={options.dailyLimit} />}
      <UnplannedTasks {...controls} items={unplanned} entries={entries} />
      {error && <Text accessibilityRole="alert" style={[styles.hint, { color: themeColors.dangerColor }]}>{copy(error)}</Text>}
      {!blocks.length && <Text style={hintStyle}>{copy('no_time')}</Text>}
      {blocks.length > 0 && <>
        <Text style={hintStyle}>{copy(saveHint)}</Text>
        {saved.blocks.length > 0 && focused && <Text style={hintStyle}>{copy('replace_all')}</Text>}
        <AppButton fullWidth themeColors={themeColors} loading={saving}
          label={saved.blocks.length ? copy('replace') : t('common.save', lang)} onPress={save} />
      </>}
      <AppButton fullWidth themeColors={themeColors} disabled={saving} variant="ghost" label={copy('adjust')} onPress={closePreview} />
    </SettingsScreenLayout>;
  }

  return <SettingsScreenLayout contentContainerStyle={styles.content} key="form" title={copy('title')}>
    <Text style={hintStyle}>{copy('summary')}</Text>
    {hasFilter && (
      <SettingsGroup themeColors={themeColors}>
        <SettingsRow themeColors={themeColors} label={copy('all_schedules')}
          desc={focused ? schedules.filter(item => !item.isDeleted && scheduleIds.includes(item.id))
            .map(item => getScheduleDisplayName(item, lang)).join(', ') : undefined}
          rightContent={<AppSwitch themeColors={themeColors} accessibilityLabel={copy('all_schedules')}
            value={includeAll} onValueChange={setIncludeAll} />} />
      </SettingsGroup>
    )}
    <WeekSelector {...controls} options={options} onChange={setOptions} />
    <StudyDays {...controls} weekStart={options.weekStart} daysOff={options.daysOff} onChange={daysOff => setOptions({ ...options, daysOff })} />
    <SettingsGroup title={copy('hours')} themeColors={themeColors}>
      {['start', 'end'].map(field =>
        <TimeRow key={field} {...controls} label={t('settings.schedule_editor.timing.' + field, lang)}
          value={options[field]} onChange={value => setOptions(current => ({ ...current, [field]: value }))} />
      )}
      <DurationRow {...controls} label={copy('daily_limit')} minutes={options.dailyLimit} step={30} min={30} max={360}
        onChange={dailyLimit => setOptions({ ...options, dailyLimit })} />
      <DurationRow {...controls} label={copy('pause')} minutes={options.breakMinutes} step={5} min={0} max={60}
        onChange={breakMinutes => setOptions({ ...options, breakMinutes })} />
    </SettingsGroup>
    <DailyHours {...controls} options={options} onChange={setOptions} />
    {!validHours && <Text accessibilityRole="alert" style={[styles.hint, { color: themeColors.dangerColor }]}>
      {t('settings.schedule_editor.timing.end_before_start', lang)}
    </Text>}
    {!selected.length && <Text style={hintStyle}>{copy('empty')}</Text>}
    {selected.length > 0 && <SettingsGroup title={copy('durations')} themeColors={themeColors}>
      {selected.map(entry => {
        const { key, task, minutes } = entry;
        return <DurationRow key={key} {...controls} skip label={task.text || t('tasks.empty_text', lang)}
          desc={taskDetails(entry, lang, clock)} minutes={minutes} min={0} max={480} step={15}
          onChange={value => setDurations({ ...durations, [key]: value })} />;
      })}
    </SettingsGroup>}
    <AppButton fullWidth themeColors={themeColors} label={copy('preview')}
      disabled={!validHours || options.daysOff.length === 7 || !selected.some(task => task.minutes)}
      onPress={() => setPreview(plan())} />
    {onCancel && <AppButton fullWidth themeColors={themeColors} variant="ghost" label={t('common.cancel', lang)} onPress={onCancel} />}
  </SettingsScreenLayout>;
}

function BlockEditor({ block, entries, schedules, saved, lang, themeColors, onCancel, onSave }) {
  const [day, setDay] = useState(new Date(block.start).getDay());
  const [calendarError, setCalendarError] = useState(false);
  const title = entries.get(block.key).task.text || t('tasks.empty_text', lang);
  async function addToCalendar() {
    setCalendarError(false);
    try {
      const { openPlanEvent, exportPlanCalendar } = require('../../../../services/scheduleExportService');
      if (!await openPlanEvent(title, block.start, block.end)) {
        const event = weeklyPlanCalendar([block], entries, title);
        if (event) await exportPlanCalendar(event);
      }
    } catch {
      setCalendarError(true);
    }
  }
  const [time, setTime] = useState(dateToTimeString(new Date(block.start)));
  const [, refreshClock] = useState(Date.now);
  const copy = key => t('weekly_planner.' + key, lang);
  const { weekStart } = saved.options;
  const dates = plannerDates(weekStart);
  const date = dates.find(value => value.getDay() === day);
  const start = createDateAtTime(date, time)?.getTime();
  const move = () => start != null && movePlanBlock(schedules, saved, block, start, entries);
  const available = !!move();
  const submit = () => {
    const updated = move();
    if (updated) onSave(updated);
    else refreshClock(Date.now());
  };
  const patch = change => onSave(saved.blocks.map(value => value === block ? { ...block, ...change } : value));
  return <SettingsScreenLayout contentContainerStyle={styles.content} title={copy('block_title')}>
    <SettingsGroup title={title} themeColors={themeColors}>
      {!block.done && block.end > Date.now() && <SettingsRow themeColors={themeColors} icon={CalendarDots}
        label={copy('add_event')} onPress={addToCalendar} />}
      <SettingsRow label={copy(block.done ? 'reopen_block' : 'finish_block')} themeColors={themeColors}
        onPress={() => patch({ done: !block.done })} />
      {!block.done && <SettingsRow label={copy(block.pinned ? 'unpin' : 'pin')} themeColors={themeColors}
        onPress={() => patch({ pinned: !block.pinned })} icon={PushPin} />}
    </SettingsGroup>
    {calendarError && <Text accessibilityRole="alert" style={[styles.hint, { color: themeColors.dangerColor }]}>{copy('event_failed')}</Text>}
    {!block.done && !block.pinned && <>
      <StudyDays lang={lang} themeColors={themeColors} weekStart={weekStart} selectedDay={day} onChange={setDay} />
      <SettingsGroup themeColors={themeColors}>
        <TimeRow lang={lang} label={t('settings.schedule_editor.timing.start', lang)}
          value={time} themeColors={themeColors} onChange={setTime} />
      </SettingsGroup>
      {!available && <Text accessibilityRole="alert" style={[styles.hint, { color: themeColors.dangerColor }]}>{copy('unavailable')}</Text>}
      <AppButton fullWidth themeColors={themeColors} disabled={!available || start === block.start}
        label={copy('move')} onPress={submit} />
    </>}
    <AppButton fullWidth themeColors={themeColors} variant="ghost" label={t('common.cancel', lang)} onPress={onCancel} />
  </SettingsScreenLayout>;
}

function PlanOptions({ saved, isPremium, entries, lang, themeColors, onChange }) {
  const { enableNotifications } = useNotificationAccess();
  const dialog = useAppDialog();
  const [error, setError] = useState(null);
  const { options, copies = [] } = saved;
  const copy = key => t('weekly_planner.' + key, lang);
  const toggle = async (key, value) => {
    if (key === 'remind' && value && !await enableNotifications(NOTIFICATION_TYPES.TASK_REMINDER)) return;
    onChange({ ...saved, options: { ...options, [key]: value } });
  };
  async function exportCalendar() {
    const events = weeklyPlanCalendar(saved.blocks, entries, t('tasks.empty_text', lang));
    if (!events) {
      setError('nothing_to_export');
      return;
    }
    setError(null);
    try {
      await require('../../../../services/scheduleExportService').exportPlanCalendar(events);
    } catch {
      setError('export_failed');
    }
  }

  function snapshot() {
    const plan = { ...saved, copiedAt: Date.now() };
    delete plan.copies;
    return plan;
  }
  async function removeCopy(item) {
    if (!await dialog.confirm({ title: copy('remove_copy'), destructive: true, confirmLabel: t('common.delete', lang) })) return;
    setError(null);
    onChange({ ...saved, copies: copies.filter(value => value !== item) });
  }
  const saveCopy = () => {
    const next = { ...saved, copies: [snapshot(), ...copies] };
    if (JSON.stringify(next).length > 180_000) {
      setError('copies_full');
      return;
    }
    setError(null);
    onChange(next);
  };
  const activate = item => {
    const next = [snapshot(), ...copies.filter(value => value !== item)];
    onChange({ ...item, usedFreePlan: saved.usedFreePlan, copies: next });
  };
  return <>
    <SettingsGroup themeColors={themeColors}>
      {options && ['auto', 'remind', 'widget'].map(key =>
        (key !== 'auto' || isPremium) && (key !== 'widget' || Platform.OS !== 'web') &&
          <SettingsRow key={key} themeColors={themeColors} label={copy(key)}
            rightContent={<AppSwitch themeColors={themeColors} accessibilityLabel={copy(key)}
              value={!!options[key]} onValueChange={value => toggle(key, value)} />} />)}
      <SettingsRow themeColors={themeColors} label={copy('calendar')} onPress={exportCalendar} />
      {isPremium && <SettingsRow themeColors={themeColors} label={copy('save_copy')} onPress={saveCopy} />}
    </SettingsGroup>
    {error && <Text accessibilityRole="alert" style={[styles.hint, { color: themeColors.dangerColor }]}>{copy(error)}</Text>}
    {copies.length > 0 && <SettingsGroup title={copy('copies')} themeColors={themeColors}>
      {copies.map((item, index) => <SettingsRow key={index} themeColors={themeColors}
        label={formatOccurrenceDayLabel(item.options?.weekStart || formatLocalDateKey(item.blocks[0]?.start), lang)}
        desc={new Date(item.copiedAt).toLocaleString(getLocale(lang))}
        rightContent={<View style={styles.stepper}>
          {isPremium && <AppButton themeColors={themeColors} variant="ghost" label={copy('activate')}
            onPress={() => activate(item)} />}
          <AppButton themeColors={themeColors} variant="ghost" label={t('common.delete', lang)}
            onPress={() => removeCopy(item)} />
        </View>} wrapRightContent />)}
    </SettingsGroup>}
  </>;
}

function Planner({ userId, synced, schedules, scheduleIds, lang, themeColors, isPremium, freePlanId, refreshAccess, onShowPremium }) {
  const { toggleCompleted } = useTaskActions({ isPremium });
  const { setGlobalDraft } = useScheduleActions();
  const [activeBlock, setActiveBlock] = useState(null);
  const mounted = useRef(false);
  const [{ saved, base }, setPlan] = useState({});
  const [retry, setRetry] = useState(0);
  const [failed, setFailed] = useState(false);
  const [editingPlan, setEditingPlan] = useState(null);
  const [conflict, setConflict] = useState(false);
  const entries = useMemo(() => new Map(getPlannerTasks(schedules).map(entry => [entry.key, entry])), [schedules]);
  const copy = key => t(`weekly_planner.${key}`, lang);

  useEffect(() => {
    mounted.current = true;
    let active = true;
    async function load() {
      const cloud = synced && normalizeWeeklyPlan(synced);
      const saved = await loadWeeklyPlan(userId, freePlanId, cloud);
      if (!active) return;
      const importing = saved !== cloud && saved.blocks.length > 0;
      setPlan(previous => ({
        base: importing ? saved : synced,
        saved: hasScheduleDataChanged(previous.saved, saved) ? saved : previous.saved,
      }));
      if (importing) {
        setGlobalDraft(prev => prev.weeklyPlan === synced ? { ...prev, weeklyPlan: saved } : prev);
      }
    }
    load().catch(() => {
      if (active) {
        setFailed(true);
        setPlan({});
      }
    });
    return () => { active = false; mounted.current = false; };
  }, [userId, freePlanId, retry, synced, setGlobalDraft]);

  function change(next) {
    if (!mounted.current) return;
    // A permission prompt or confirmation may outlive the plan shown when it opened.
    let applied = false;
    setGlobalDraft(previous => {
      if (hasScheduleDataChanged(previous.weeklyPlan, base)) return previous;
      applied = true;
      return { ...previous, weeklyPlan: next };
    });
    if (applied) setPlan({ base: next, saved: next });
    setConflict(!applied);
    setActiveBlock(null);
    setEditingPlan(null);
  }

  if (!saved) {
    return <SettingsScreenLayout contentContainerStyle={styles.content} title={copy('title')}>
      {failed ? <>
        <Text accessibilityRole="alert" style={[styles.hint, { color: themeColors.dangerColor }]}>{copy('load_error')}</Text>
        <AppButton fullWidth themeColors={themeColors} label={t('common.retry', lang)}
          onPress={() => { setFailed(false); setRetry(retry + 1); }} />
      </> : <MorphingLoader size={36} style={styles.loader} />}
    </SettingsScreenLayout>;
  }

  const canPlan = isPremium || (!saved.usedFreePlan && !freePlanId);
  const blocks = saved.blocks.filter(block => entries.has(block.key));
  const progress = getPlanProgress(schedules, saved);
  const hasPlan = saved.blocks.length || saved.copies?.length || saved.options;
  if (activeBlock && isPremium && blocks.includes(activeBlock)) {
    return <BlockEditor {...{ entries, schedules, saved, lang, themeColors }} block={activeBlock}
      onCancel={() => setActiveBlock(null)} onSave={blocks => change({ ...saved, blocks })} />;
  }
  if (canPlan && entries.size > 0 && (editingPlan === saved || !hasPlan)) {
    return <PlanEditor {...{ userId, entries, schedules, scheduleIds, saved, lang, themeColors, refreshAccess }}
      isPremium={isPremium} onCancel={hasPlan ? () => setEditingPlan(null) : undefined} onSaved={change} />;
  }

  return <SettingsScreenLayout contentContainerStyle={styles.content} title={copy('title')}>
    {(conflict || (editingPlan && editingPlan !== saved) || (activeBlock && !blocks.includes(activeBlock))) &&
      <Text accessibilityRole="alert" style={[styles.hint, { color: themeColors.dangerColor }]}>{copy('sync_conflict')}</Text>}
    {!entries.size && <SettingsGroup themeColors={themeColors}>
      <SettingsRow icon={CalendarDots} themeColors={themeColors} label={copy('empty')} desc={copy('add_tasks')} />
    </SettingsGroup>}
    {!!hasPlan && <>
      <SettingsGroup themeColors={themeColors}>
        <SettingsRow themeColors={themeColors} icon={CalendarCheck} label={copy('saved')} desc={copy(userId ? 'synced' : 'local')} />
        {progress.planned > 0 && <SettingsRow themeColors={themeColors} label={copy('progress')}
          value={Math.round(100 * progress.done / progress.planned) + '%'}
          desc={t('weekly_planner.minutes_done', lang, {
            done: formatDurationLabel(progress.done, lang), total: formatDurationLabel(progress.planned, lang),
          })} />}
      </SettingsGroup>
      <PlanDays themeColors={themeColors} lang={lang} blocks={blocks} entries={entries} schedules={schedules}
        dailyLimit={saved.options?.dailyLimit} onComplete={toggleCompleted}
        onEdit={isPremium && saved.options ? setActiveBlock : undefined} />
      <PlanOptions {...{ saved, isPremium, entries, lang, themeColors }} onChange={change} />
    </>}
    <UnplannedTasks themeColors={themeColors} lang={lang} items={getUnplannedTasks(saved, entries)} entries={entries} />
    {canPlan && entries.size > 0 && <AppButton themeColors={themeColors} fullWidth label={copy('replan')}
      onPress={() => { setConflict(false); setActiveBlock(null); setEditingPlan(saved); }} />}
    {!canPlan && <View style={styles.actions}>
      <Text style={[styles.hint, { color: themeColors.textColor2 }]}>{copy('used')}</Text>
      <AppButton fullWidth themeColors={themeColors} label={t('settings.account_settings.premium', lang)} onPress={onShowPremium} />
    </View>}
  </SettingsScreenLayout>;
}

export default function WeeklyPlanner(props) {
  const { user, guest, global, schedules, isLoading } = useScheduleData();
  const startingWeek = global?.starting_week;
  const plannerSchedules = useMemo(() => schedules.map(schedule =>
    withStartingWeekFallback(schedule, { starting_week: startingWeek })
  ), [schedules, startingWeek]);
  const userId = guest ? null : user?.uid;
  if (isLoading || (!guest && !userId)) return null;
  return <Planner key={guest ? 'guest' : 'user:' + userId} {...props} userId={userId} synced={global?.weeklyPlan} schedules={plannerSchedules} />;
}

const styles = StyleSheet.create({
  loader: { alignSelf: 'center' },
  stepper: { alignItems: 'center', flexDirection: 'row', gap: SPACE.sm },
  duration: { ...TYPE.label, textAlign: 'center', minWidth: 68, fontVariant: ['tabular-nums'] },
  content: { paddingHorizontal: SPACE.lg },
  hint: { ...TYPE.body, marginBottom: SPACE.lg },
  actions: { marginTop: SPACE.lg },
});
