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
import { focusHistory } from '../../../../utils/focusTimer';
import { getLocale, t } from '../../../../utils/i18n';
import { hasScheduleDataChanged } from '../../../../utils/scheduleDataFingerprint';
import { formatDurationLabel, getScheduleDisplayName } from '../../../../utils/scheduleDisplay';
import { withStartingWeekFallback } from '../../../../utils/scheduleRecordMerge';
import { createDateAtTime, formatLocalDateKey } from '../../../../utils/scheduleTime';
import { formatOccurrenceDayLabel } from '../../../../utils/taskLessonLinking';
import { weeklyPlanCalendar } from '../../../../utils/weeklyPlanCalendar';
import { DailyHours, StudyDays, TimeRow, WeekSelector } from './PlannerAvailability';
import {
  DEFAULT_STUDY_HOURS, MAX_PLAN_MINUTES, buildWeeklyPlan, deadlineForecast, longerStudyDay, estimatedWorkMinutes, workMinutes,
  planChanges, rememberPlan, restorePlan, restorePlanOptions, reviseRemaining,
  getPlanBlocksWithStatus, getPlannerTasks, getPlanProgress, getUnplannedTasks,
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

function PlanDays({ blocks, entries, schedules, lang, themeColors, options, onComplete, onEdit }) {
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
  for (const block of getPlanBlocksWithStatus(schedules, blocks, entries, now, options)) {
    const key = formatLocalDateKey(block.start);
    if (!days.has(key)) days.set(key, []);
    days.get(key).push(block);
  }
  return Array.from(days, ([date, items]) => (
    <SettingsGroup key={date} title={formatOccurrenceDayLabel(date, lang)} themeColors={themeColors}>
      {items.reduce((sum, block) => sum + (block.end - block.start) / 60000, 0) >= options?.dailyLimit &&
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
          desc={desc} danger={['class_conflict', 'deadline_conflict', 'too_early', 'busy'].includes(status)}
          iconColor={status === 'ended' ? themeColors.textColor2 : undefined} />;
      })}
    </SettingsGroup>
  ));
}

function Forecast({ tasks, blocks, schedules, entries, lang, themeColors, options }) {
  const clock = useTimeFormat();
  const now = Date.now();
  const status = getPlanBlocksWithStatus(schedules, blocks, entries, now, options);
  const last = formatLocalDateKey(plannerDates(options.weekStart)[6]);
  const forecast = deadlineForecast(tasks.filter(item => !item.task.studyFrom || item.task.studyFrom <= last), status, now);
  const duration = minutes => formatDurationLabel(minutes, lang);
  if (!forecast.length) return null;
  return <SettingsGroup title={t('weekly_planner.forecast', lang)} themeColors={themeColors}>
    {forecast.map(({ key, allocated, remaining, missing }) => {
      const entry = entries.get(key);
      return <SettingsRow key={key} themeColors={themeColors} label={entry.task.text || t('tasks.empty_text', lang)}
        desc={taskDetails(entry, lang, clock)} valuePosition="below" wrapRightContent
        value={t(missing ? 'weekly_planner.shortfall' : 'weekly_planner.fits', lang, {
          time: duration(allocated), total: duration(remaining), missing: duration(missing),
        })} />;
    })}
  </SettingsGroup>;
}

function Changes({ before, after, schedules, entries, lang, themeColors }) {
  const clock = useTimeFormat();
  if (!before.length) return null;
  const changes = planChanges(before, after).filter(item => entries.has(item.key));
  if (!changes.length) return null;
  const stamp = block => block ? formatOccurrenceDayLabel(formatLocalDateKey(block.start), lang) + ' '
    + clock.range(dateToTimeString(new Date(block.start)), dateToTimeString(new Date(block.end))) : '—';
  const status = getPlanBlocksWithStatus(schedules, before.filter(block => entries.has(block.key)), entries);
  return <SettingsGroup themeColors={themeColors} title={t('weekly_planner.changes', lang)}>
    {changes.map((item, index) => {
      const reason = status.find(block => block.key === item.key && block.start === item.before?.start)?.status;
      return <SettingsRow key={index} themeColors={themeColors} label={entries.get(item.key).task.text}
        desc={t('weekly_planner.' + (reason ? 'block_' + reason : 'redistributed'), lang)}
        valuePosition="below" value={stamp(item.before) + ' → ' + stamp(item.after)} />;
    })}
  </SettingsGroup>;
}

function PlanReview({ saved, schedules, entries, blocks, themeColors, lang, onChange, onEdit }) {
  const [expanded, setExpanded] = useState(false);
  const common = { lang, themeColors, entries, schedules };
  const [, refresh] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => refresh(Date.now()), 60000);
    return () => clearInterval(timer);
  }, []);
  const previous = saved.previous;
  const items = [...entries.values()].filter(entry => saved.durations?.[entry.key] != null)
    .map(entry => ({ ...entry, minutes: workMinutes(saved, entry) }));
  const clock = useTimeFormat();
  const now = Date.now();
  const status = getPlanBlocksWithStatus(schedules, blocks, entries, now, saved.options);
  const next = blocks.find((block, index) => !status[index].status && block.end > now);
  const restore = () => restorePlan(schedules, saved, entries);
  const canUndo = expanded && previous && !!restore();
  const copy = key => t('weekly_planner.' + key, lang);
  return <>
    <SettingsGroup themeColors={themeColors}>
      {next && <SettingsRow themeColors={themeColors} label={copy(next.start <= now ? 'now' : 'next_block')}
        desc={entries.get(next.key).task.text} value={[formatOccurrenceDayLabel(formatLocalDateKey(next.start), lang),
          clock.time(dateToTimeString(new Date(next.start)))].join(" ")}
        onPress={() => onEdit(next)} />}
      <SettingsRow themeColors={themeColors} label={copy('review')} accessibilityState={{ expanded }}
        desc={saved.options.auto ? undefined : copy('auto_hint')} onPress={() => setExpanded(!expanded)} />
    </SettingsGroup>
    {expanded && <>
      <Forecast {...common} options={saved.options} tasks={items} blocks={blocks} />
      {previous && <>
        <Changes {...common} before={previous.blocks} after={blocks} />
        <SettingsGroup themeColors={themeColors}>
          <SettingsRow themeColors={themeColors} label={copy('undo')} desc={copy(canUndo ? 'undo_hint' : 'undo_invalid')}
            disabled={!canUndo} onPress={() => {
              const restored = restore();
              if (restored) onChange(restored);
            }} />
        </SettingsGroup>
      </>}
    </>}
  </>;
}

function Remaining({ saved, schedules, entry, lang, themeColors, onChange }) {
  const { global } = useScheduleData();
  const { key, task, schedule } = entry;
  const session = focusHistory(global?.focus).find(item => item.scheduleId === schedule.id && item.taskId === task.id);
  const [edit, setEdit] = useState(null);
  if (!session || session.id === saved.confirmed?.[key]?.id || saved.durations?.[key] == null) return null;
  const minutes = edit?.id === session.id ? edit.minutes : null;
  const elapsed = Math.round(session.duration / 60000);
  const done = saved.blocks.reduce((sum, block) => block.key === key && block.done
    ? sum + (block.end - block.start) / 60000 : sum, 0);
  const value = minutes ?? Math.max(0, workMinutes(saved, entry) - done - elapsed);
  const update = () => reviseRemaining(schedules, saved, key, value, session.id);
  return <SettingsGroup themeColors={themeColors} title={t('weekly_planner.focused', lang, {
    time: formatDurationLabel(elapsed, lang),
  })}>
    <DurationRow label={t('weekly_planner.remaining', lang)} minutes={value} lang={lang} themeColors={themeColors}
      min={0} max={MAX_PLAN_MINUTES - done} step={5} onChange={next =>
        setEdit({ id: session.id, minutes: Math.max(0, Math.min(MAX_PLAN_MINUTES - done, next)) })} />
    <SettingsRow themeColors={themeColors} label={t('weekly_planner.confirm_time', lang)}
      desc={t('weekly_planner.rounded', lang)} disabled={!update()} onPress={() => {
        const result = update();
        if (result) onChange(result);
      }} />
  </SettingsGroup>;
}

function PlanEditor({ examButton, canPlan, userId, schedules, scheduleIds, saved, entries, lang, themeColors, isPremium, onSaved, onCancel, refreshAccess }) {
  const [error, setError] = useState(null);
  const [preview, setPreview] = useState(null);
  const [saving, setSaving] = useState(false);
  const [options, setOptions] = useState(() => ({
    ...DEFAULT_STUDY_HOURS,
    ...saved.options,
    weekStart: saved.options?.weekStart >= formatLocalDateKey() ? saved.options.weekStart : formatLocalDateKey(),
    catchUp: isPremium && !!saved.options?.catchUp,
    auto: isPremium && (saved.options?.auto ?? true),
  }));
  const [durations, setDurations] = useState(() => Object.fromEntries(Object.entries(saved.durations ?? {}).filter(([key]) => !saved.fromTask?.[key])));
  const [confirmed, setConfirmed] = useState(saved.confirmed ?? {});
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
  const allowed = settings => isPremium ? settings : { ...settings, auto: false, catchUp: false };
  const plan = (input = options) => {
    const settings = allowed(input);
    const now = Date.now();
    const included = new Set(selected.filter(entry => entry.minutes > 0).map(entry => entry.key));
    const blocks = saved.blocks.filter(block => block.pinned || block.done || included.has(block.key));
    const reserved = getReservedPlanBlocks(schedules, blocks, entries, settings, now);
    const result = buildWeeklyPlan(schedules, selected, settings, now, reserved);
    const dates = new Set(plannerDates(settings.weekStart).map(formatLocalDateKey));
    const hasWork = result.blocks.some(block => !block.done && block.end > now && included.has(block.key)
      && dates.has(formatLocalDateKey(block.start)));
    const offer = isPremium && longerStudyDay(schedules, selected, settings, now, reserved, result);
    return { ...result, offer, hasWork };
  };
  const closePreview = () => {
    setPreview(null);
    setError(null);
  };

  async function save() {
    if (!canPlan || saving || !preview?.hasWork) return;
    const fresh = plan();
    if (JSON.stringify(fresh) !== JSON.stringify(preview)) {
      setPreview(fresh);
      setError('changed');
      return;
    }
    setSaving(true);
    try {
      const next = await saveWeeklyPlan(userId, preview.blocks, isPremium, {
        options: allowed(options),
        copies: saved.copies,
        usedFreePlan: saved.usedFreePlan, freePlanId: saved.freePlanId, freePlanResetAt: saved.freePlanResetAt,
        confirmed,
        fromTask: Object.fromEntries(selected.filter(({ key }) => durations[key] == null).map(({ key }) => [key, true])),
        durations: Object.fromEntries(selected.map(({ key, minutes }) => [key, minutes])),
        scheduleIds: focused ? scheduleIds : null,
      });
      onSaved(isPremium ? rememberPlan(saved, next) : next);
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
      {isPremium && <>
        <Forecast {...controls} {...{ blocks, schedules, entries, options }}
          tasks={selected.map(item => ({ ...item, minutes: confirmed[item.key]?.minutes ?? item.minutes }))} />
        <Changes {...controls} before={saved.blocks} after={blocks} entries={entries} schedules={schedules} />
        {preview.offer && <AppButton themeColors={themeColors} variant="tinted"
          label={t('weekly_planner.extend', lang, {
            time: formatDurationLabel(preview.offer.dailyLimit, lang), gain: formatDurationLabel(preview.offer.gained, lang),
          })} onPress={() => {
            const next = { ...options, dailyLimit: preview.offer.dailyLimit };
            setOptions(next);
            setPreview(plan(next));
          }} />}
      </>}
      {blocks.length > 0 && <PlanDays {...controls} blocks={blocks} entries={entries} schedules={schedules} options={options} />}
      <UnplannedTasks {...controls} items={unplanned} entries={entries} />
      {error && <Text accessibilityRole="alert" style={[styles.hint, { color: themeColors.dangerColor }]}>{copy(error)}</Text>}
      {!preview.hasWork && <Text style={hintStyle}>{copy('no_time')}</Text>}
      {canPlan && preview.hasWork && <>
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
    {examButton}
    {hasFilter && (
      <SettingsGroup themeColors={themeColors}>
        <SettingsRow themeColors={themeColors} label={copy('all_schedules')}
          desc={focused ? schedules.filter(item => !item.isDeleted && scheduleIds.includes(item.id))
            .map(item => getScheduleDisplayName(item, lang)).join(', ') : undefined}
          rightContent={<AppSwitch themeColors={themeColors} accessibilityLabel={copy('all_schedules')}
            value={includeAll} onValueChange={setIncludeAll} />} />
      </SettingsGroup>
    )}
    {isPremium && <SettingsGroup themeColors={themeColors}>
      {['auto', 'catchUp'].map(key => <SettingsRow key={key} themeColors={themeColors}
        label={copy(key)} desc={copy(key + '_hint')}
        rightContent={<AppSwitch themeColors={themeColors} accessibilityLabel={copy(key)}
          value={options[key]} onValueChange={value => setOptions({ ...options, [key]: value })} />} />)}
    </SettingsGroup>}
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
        const source = durations[key] != null ? 'estimate_plan' : task.estimatedMinutes ? 'estimate_task' : 'estimate_default';
        return <DurationRow key={key} {...controls} skip label={task.text || t('tasks.empty_text', lang)}
          desc={[taskDetails(entry, lang, clock), copy(source)].join(' · ')} minutes={minutes} min={0} max={MAX_PLAN_MINUTES} step={15}
          onChange={value => {
            setDurations({ ...durations, [key]: value });
            if (confirmed[key]) setConfirmed({ ...confirmed, [key]: { id: confirmed[key].id } });
          }} />;
      })}
    </SettingsGroup>}
    <AppButton fullWidth themeColors={themeColors} label={copy('preview')}
      disabled={!validHours || options.daysOff.length === 7 || !selected.some(task => task.minutes)}
      onPress={() => setPreview(plan())} />
    {onCancel && <AppButton fullWidth themeColors={themeColors} variant="ghost" label={t('common.cancel', lang)} onPress={onCancel} />}
  </SettingsScreenLayout>;
}

function BlockEditor({ isPremium, onChange, block, entries, schedules, saved, lang, themeColors, onCancel, onSave }) {
  const [focus, setFocus] = useState(false);
  const FocusPanel = focus && isPremium ? require('../../../Tasks/components/FocusPanel').default : null;
  const entry = entries.get(block.key);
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
  const move = () => start != null && movePlanBlock(schedules, saved, block, start, entries, Date.now(), isPremium);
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
      {isPremium && !block.done && <SettingsRow themeColors={themeColors} icon={Timer} label={t('study.focus', lang)}
        accessibilityState={{ expanded: focus }} onPress={() => setFocus(value => !value)} />}
      {!block.done && (isPremium || block.pinned) && <SettingsRow label={copy(block.pinned ? 'unpin' : 'pin')} themeColors={themeColors}
        onPress={() => patch({ pinned: !block.pinned })} icon={PushPin} />}
    </SettingsGroup>
    {FocusPanel && <FocusPanel themeColors={themeColors} task={entry.task} scheduleId={entry.schedule.id} />}
    {isPremium && !block.done && <Remaining {...{ saved, schedules, entry, lang, themeColors, onChange }} />}
    {calendarError && <Text accessibilityRole="alert" style={[styles.hint, { color: themeColors.dangerColor }]}>{copy('event_failed')}</Text>}
    {!block.done && !block.pinned && <>
      <StudyDays lang={lang} themeColors={themeColors} weekStart={weekStart} selectedDay={day} onChange={setDay} />
      <SettingsGroup themeColors={themeColors}>
        <TimeRow lang={lang} label={t('settings.schedule_editor.timing.start', lang)}
          value={time} themeColors={themeColors} onChange={setTime} />
      </SettingsGroup>
      {!available && <Text accessibilityRole="alert" style={[styles.hint, { color: themeColors.dangerColor }]}>{copy('unavailable')}</Text>}
      <AppButton fullWidth themeColors={themeColors} disabled={!available || start === block.start}
        label={copy(isPremium ? 'move' : 'move_free')} onPress={submit} />
    </>}
    <AppButton fullWidth themeColors={themeColors} variant="ghost" label={t('common.cancel', lang)} onPress={onCancel} />
  </SettingsScreenLayout>;
}

function PlanOptions({ schedules, saved, isPremium, entries, lang, themeColors, onChange }) {
  const { enableNotifications } = useNotificationAccess();
  const dialog = useAppDialog();
  const [error, setError] = useState(null);
  const { options, copies = [] } = saved;
  const [viewing, setViewing] = useState(null);
  const copy = key => t('weekly_planner.' + key, lang);
  const toggle = async (key, value) => {
    if (key === 'remind' && value && !await enableNotifications(NOTIFICATION_TYPES.TASK_REMINDER)) return;
    onChange({ ...saved, options: { ...options, [key]: value } });
  };
  async function exportCalendar(plan = saved) {
    const events = weeklyPlanCalendar(plan.blocks, entries, t('tasks.empty_text', lang));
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
    delete plan.previous;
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
    onChange({ ...item, usedFreePlan: saved.usedFreePlan, copies: next,
      ...(item.options && { options: restorePlanOptions(item.options, saved.options) }),
      freePlanResetAt: saved.freePlanResetAt ?? 0, freePlanId: saved.freePlanId ?? null });
  };
  return <>
    <SettingsGroup themeColors={themeColors}>
      {options && ['auto', 'remind', 'widget'].map(key =>
        (key !== 'auto' || isPremium) && (key !== 'widget' || Platform.OS !== 'web') &&
          <SettingsRow key={key} themeColors={themeColors} label={copy(key)}
            rightContent={<AppSwitch themeColors={themeColors} accessibilityLabel={copy(key)}
              value={!!options[key]} onValueChange={value => toggle(key, value)} />} />)}
      <SettingsRow themeColors={themeColors} label={copy('calendar')} onPress={() => exportCalendar()} />
      {isPremium && <SettingsRow themeColors={themeColors} label={copy('save_copy')} onPress={saveCopy} />}
    </SettingsGroup>
    {error && <Text accessibilityRole="alert" style={[styles.hint, { color: themeColors.dangerColor }]}>{copy(error)}</Text>}
    {copies.length > 0 && <SettingsGroup title={copy('copies')} themeColors={themeColors}>
      {copies.map((item, index) => <SettingsRow key={index} themeColors={themeColors}
        label={formatOccurrenceDayLabel(item.options?.weekStart || formatLocalDateKey(item.blocks[0]?.start), lang)}
        desc={new Date(item.copiedAt).toLocaleString(getLocale(lang))}
        rightContent={<View style={styles.stepper}>
          <AppButton themeColors={themeColors} variant="ghost" label={copy('view_copy')}
            onPress={() => setViewing(viewing === item ? null : item)} />
          {isPremium && <AppButton themeColors={themeColors} variant="ghost" label={copy('activate')}
            onPress={() => activate(item)} />}
          <AppButton themeColors={themeColors} variant="ghost" label={t('common.delete', lang)}
            onPress={() => removeCopy(item)} />
        </View>} wrapRightContent />)}
    </SettingsGroup>}
    {viewing && copies.includes(viewing) && <>
      <PlanDays blocks={viewing.blocks.filter(item => entries.has(item.key))} {...{ entries, schedules, lang, themeColors }}
        options={viewing.options} />
      <AppButton themeColors={themeColors} variant="tinted" label={copy('calendar')} onPress={() => exportCalendar(viewing)} />
    </>}
  </>;
}

function Planner({ trialAvailable, userId, synced, schedules, scheduleIds, lang, themeColors, isPremium, freePlanId, freePlanResetAt, refreshAccess, onShowPremium }) {
  const { toggleCompleted } = useTaskActions({ isPremium });
  const { setGlobalDraft } = useScheduleActions();
  const [exam, setExam] = useState(false);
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
      const saved = await loadWeeklyPlan(userId, freePlanId, cloud, freePlanResetAt);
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
  }, [userId, freePlanId, freePlanResetAt, retry, synced, setGlobalDraft]);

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

  const resetAt = Math.max(saved?.freePlanResetAt || 0, freePlanResetAt || 0);
  const [, refreshClock] = useState(Date.now);
  useEffect(() => {
    const delay = resetAt - Date.now();
    if (delay <= 0 || isPremium) return;
    const timer = setTimeout(() => refreshClock(Date.now()), Math.min(delay + 1, 2 ** 31 - 1));
    return () => clearTimeout(timer);
  }, [resetAt, isPremium]);

  if (!saved) {
    return <SettingsScreenLayout contentContainerStyle={styles.content} title={copy('title')}>
      {failed ? <>
        <Text accessibilityRole="alert" style={[styles.hint, { color: themeColors.dangerColor }]}>{copy('load_error')}</Text>
        <AppButton fullWidth themeColors={themeColors} label={t('common.retry', lang)}
          onPress={() => { setFailed(false); setRetry(retry + 1); }} />
      </> : <MorphingLoader size={36} color={themeColors.textColor2} style={styles.loader} />}
    </SettingsScreenLayout>;
  }

  const targets = schedules.filter(item => !item.isDeleted && (!scheduleIds?.length || scheduleIds.includes(item.id)));
  if (exam && isPremium && targets.length) {
    const ExamPreparation = require('./ExamPreparation').default;
    return <ExamPreparation {...{ lang, themeColors }} schedules={targets} onClose={() => setExam(false)} />;
  }
  const examButton = isPremium && targets.length > 0 && <AppButton themeColors={themeColors} variant="tinted" style={styles.exam}
    label={copy('exam')} onPress={() => setExam(true)} />;
  const canPlan = isPremium || resetAt <= Date.now();
  const blocks = saved.blocks.filter(block => entries.has(block.key));
  const progress = getPlanProgress(schedules, saved);
  const hasPlan = saved.blocks.length || saved.copies?.length || saved.options;
  if (activeBlock && blocks.includes(activeBlock)) {
    return <BlockEditor onChange={change} {...{ isPremium, entries, schedules, saved, lang, themeColors }} block={activeBlock}
      onCancel={() => setActiveBlock(null)} onSave={blocks => change({ ...saved, blocks, previous: null })} />;
  }
  if (entries.size > 0 && (editingPlan === saved || (canPlan && !hasPlan))) {
    return <PlanEditor {...{ examButton, canPlan, userId, entries, schedules, scheduleIds, saved, lang, themeColors, refreshAccess }}
      isPremium={isPremium} onCancel={hasPlan || !canPlan ? () => setEditingPlan(null) : undefined} onSaved={change} />;
  }

  const conflictOffer = !isPremium && trialAvailable && blocks.length > 0 &&
    getPlanBlocksWithStatus(schedules, blocks, entries, Date.now(), saved.options)
      .some(item => ['class_conflict', 'ended', 'busy'].includes(item.status) && !item.pinned);
  return <SettingsScreenLayout contentContainerStyle={styles.content} title={copy('title')}>
    {examButton}
    {conflictOffer && <SettingsGroup themeColors={themeColors}>
      <SettingsRow themeColors={themeColors} label={copy('try_replan')} desc={copy('try_hint')} onPress={onShowPremium} />
    </SettingsGroup>}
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
      {isPremium && saved.options && <PlanReview {...{ saved, schedules, entries, blocks, lang, themeColors }}
        onChange={change} onEdit={setActiveBlock} />}
      <PlanDays themeColors={themeColors} lang={lang} blocks={blocks} entries={entries} schedules={schedules}
        options={saved.options} onComplete={toggleCompleted}
        onEdit={saved.options ? setActiveBlock : undefined} />
      <PlanOptions {...{ schedules, saved, isPremium, entries, lang, themeColors }} onChange={change} />
    </>}
    <UnplannedTasks themeColors={themeColors} lang={lang} items={getUnplannedTasks(saved, entries)} entries={entries} />
    {entries.size > 0 && <AppButton themeColors={themeColors} fullWidth label={copy(canPlan ? 'replan' : 'preview')}
      onPress={() => { setConflict(false); setActiveBlock(null); setEditingPlan(saved); }} />}
    {!canPlan && <View style={styles.actions}>
      <Text style={[styles.hint, { color: themeColors.textColor2 }]}>{t('weekly_planner.used', lang, { date: new Date(resetAt).toLocaleString(getLocale(lang)) })}</Text>
      {!conflictOffer && <AppButton fullWidth themeColors={themeColors} label={t('settings.account_settings.premium', lang)} onPress={onShowPremium} />}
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
  exam: { marginBottom: SPACE.lg },
});
