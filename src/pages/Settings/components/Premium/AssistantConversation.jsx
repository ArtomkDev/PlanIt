import { orbitEnabled } from '../../../../config/storeEdition.cjs';
import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { ArrowClockwise, CalendarBlank, CalendarCheck, ChatCircle, Check, CheckSquare, Copy, Plus, WarningCircle } from 'phosphor-react-native';
import AppButton from '../../../../components/ui/AppButton';
import IconButton from '../../../../components/ui/IconButton';
import SettingsGroup from '../../../../components/ui/SettingsKit/SettingsGroup';
import SettingsRow from '../../../../components/ui/SettingsKit/SettingsRow';
import { RADIUS, SPACE, TYPE } from '../../../../config/uiTokens';
import { useTimeFormat } from '../../../../context/TimeFormatContext';
import { isAssistantInterrupted } from '../../../../services/taskAssistantQueue';
import { chatTitle, loadAssistantPage } from '../../../../services/taskAssistantStorage';
import { getLocale, t } from '../../../../utils/i18n';
import { normalizeScheduleDate } from '../../../../utils/scheduleTime';
import { isClassChange } from '../../../../utils/assistantClasses';
import { describeTaskUpdate } from '../../../../utils/taskDraftReview';
import AssistantClassIcon from './AssistantClassIcon';
import AssistantMark from './AssistantMark';
import { FileChip } from './FileDrafts';

function Message({ text, files, themeColors, lang, repeatLabel, onRepeat }) {
  const [feedback, setFeedback] = useState(null);
  const label = t('task_assistant.copy_message', lang);
  useEffect(() => {
    if (!feedback) return;
    const timer = setTimeout(() => setFeedback(null), 3000);
    return () => clearTimeout(timer);
  }, [feedback]);
  const copy = async () => {
    try {
      const success = await Clipboard.setStringAsync(text);
      setFeedback(success === false ? 'failed' : 'copied');
    } catch {
      setFeedback('failed');
    }
  };
  return <View>
    <View style={[styles.bubble, { backgroundColor: themeColors.accentSoft }]}>
      {!!text && <Text selectable style={[TYPE.body, { color: themeColors.textColor }]}>{text}</Text>}
      {files?.map((file, index) => <FileChip key={index} name={file.name} mimeType={file.mimeType} themeColors={themeColors} />)}
    </View>
    {!!text && <View style={styles.actions}>
      {!!feedback && <Text accessibilityLiveRegion="polite" style={[TYPE.caption, styles.flex, { color: themeColors.textColor2 }]}>
        {t(feedback === 'copied' ? 'common.copied' : 'task_assistant.copy_failed', lang)}
      </Text>}
      <IconButton themeColors={themeColors} icon={feedback === 'copied' ? Check : Copy} iconSize={18}
        color={themeColors.textColor2} accessibilityLabel={label} tooltip={label} onPress={copy} />
      <IconButton themeColors={themeColors} icon={ArrowClockwise} iconSize={18} color={themeColors.textColor2}
        accessibilityLabel={repeatLabel} tooltip={repeatLabel} disabled={!onRepeat} onPress={() => onRepeat(text)} />
    </View>}
  </View>;
}

function ChangeDetails({ change, lang, themeColors }) {
  const clock = useTimeFormat();
  const when = ref => ref && [ref.date && normalizeScheduleDate(ref.date).toLocaleDateString(getLocale(lang)),
    clock.range(ref.start, ref.end)].filter(Boolean).join(' · ');
  const before = when(change.before);
  const after = when(change);
  const date = before && before !== after ? [before, after].filter(Boolean).join(' → ') : after;
  const room = change.previousRoom ? change.previousRoom + ' → ' + change.room : change.room;
  return <View style={styles.details}>
    <View style={styles.changeTitle}>
      {(change.appearance || change.subject || isClassChange(change)) &&
        <AssistantClassIcon appearance={change.appearance} themeColors={themeColors} />}
      <View style={styles.flex}>
        <Text style={[TYPE.caption, { color: themeColors.accentTextColor }]}>
          {t('task_assistant.changes.' + change.operation, lang)}
        </Text>
        <Text selectable style={[TYPE.body, { color: themeColors.textColor }]}>
          {change.previousText && change.previousText !== change.text ? change.previousText + ' → ' : ''}{change.text}
        </Text>
      </View>
    </View>
    {change.operation === 'updateTask' && (orbitEnabled || !change.changes?.difficulty) && <Text style={[TYPE.caption, { color: themeColors.textColor2 }]}>
      {describeTaskUpdate(change.changes, lang)}
    </Text>}
    {!!(date || room || change.subject) && <Text style={[TYPE.caption, { color: themeColors.textColor2 }]}>
      {[change.subject, date, room].filter(Boolean).join(' · ')}
    </Text>}
    {!!change.files?.length && <Text style={[TYPE.caption, { color: themeColors.textColor2 }]}>{change.files.join(', ')}</Text>}
    {!!change.week && <Text style={[TYPE.caption, { color: themeColors.textColor2 }]}>
      {change.scope === 'once' ? t('task_assistant.scope_once', lang)
        : change.scope === 'regular' && !change.cycle ? t('task_assistant.scope_weekly', lang)
          : t('task_assistant.class_cycle', lang, { week: change.week })}
    </Text>}
  </View>;
}

function SavedChanges({ result, themeColors, lang, onShowClass, onPlanWeek, onShowTasks }) {
  const [expanded, setExpanded] = useState(false);
  const { name, count, linked, hasEdits, changes, lessonRef, scheduleId, undone } = result;
  const summary = changes.length === 1 ? t('task_assistant.changes.' + changes[0].operation, lang)
    : t(hasEdits ? 'task_assistant.updated' : 'task_assistant.added', lang, { count });
  return <View style={styles.details}>
    <Text accessibilityLiveRegion="polite" style={[TYPE.body, { color: themeColors.textColor }]}>{summary}</Text>
    {changes.length === 1 && <Text numberOfLines={2} style={[TYPE.label, { color: themeColors.textColor }]}>{changes[0].text}</Text>}
    <Text style={[TYPE.caption, { color: themeColors.textColor2 }]}>{name}</Text>
    {!!linked && <Text style={[TYPE.caption, { color: themeColors.textColor2 }]}>
      {t('task_assistant.linked', lang, { linked, total: count })}
    </Text>}
    {undone && <Text style={[TYPE.label, { color: themeColors.textColor }]}>{t('task_assistant.undone', lang)}</Text>}
    <AppButton themeColors={themeColors} variant="tinted" style={styles.toggle} aria-expanded={expanded}
      label={t(expanded ? 'task_assistant.hide_changes' : 'task_assistant.view_changes', lang)}
      onPress={() => setExpanded(!expanded)} />
    {expanded && <View style={[styles.changes, { backgroundColor: themeColors.backgroundColor2 }]}>
      {changes.map((change, index) => <ChangeDetails key={index} {...{ change, lang, themeColors }} />)}
      {lessonRef && <SettingsRow themeColors={themeColors} icon={CalendarBlank} label={t('task_assistant.show_class', lang)}
        onPress={() => onShowClass(lessonRef)} />}
      {!!count && (!undone || hasEdits) && <>
        {orbitEnabled && <SettingsRow themeColors={themeColors} icon={CalendarCheck} label={t('weekly_planner.title', lang)}
          onPress={() => onPlanWeek(scheduleId)} />}
        <SettingsRow themeColors={themeColors} icon={CheckSquare} label={t('task_assistant.show_tasks', lang)} onPress={onShowTasks} />
      </>}
    </View>}
  </View>;
}

export function AssistantHistory({ uid, scheduleId, session, lang, themeColors, onOpen, showNewChat }) {
  const clock = useTimeFormat();
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const copy = key => t('task_assistant.' + key, lang);
  const open = async chat => {
    if (!chat.storedTurns) return onOpen(chat);
    setFailed(false);
    setLoading(true);
    try {
      const turns = await loadAssistantPage(uid, scheduleId, 'closed', chat.chatId);
      if (active.current) onOpen({ ...chat, turns, storedTurns: false });
    } catch {
      setFailed(true);
      setLoading(false);
    }
  };
  const chats = [session, ...session.chats].filter(chat => chatTitle(chat) || chat.turns.length || chat.archive)
    .sort((a, b) => b.updatedAt - a.updatedAt);
  return <View style={styles.details}>
    {showNewChat && <AppButton themeColors={themeColors} icon={Plus} label={copy('new_chat')}
      disabled={loading} onPress={() => onOpen()} />}
    <Text style={[TYPE.caption, { color: themeColors.textColor2 }]}>{copy('history_hint')}</Text>
    {failed && <Text accessibilityRole="alert" style={[TYPE.caption, { color: themeColors.dangerColor }]}>
      {copy('chat_failed')}
    </Text>}
    {!chats.length && <Text style={[TYPE.body, { color: themeColors.textColor }]}>{copy('no_chats')}</Text>}
    {!!chats.length && <SettingsGroup themeColors={themeColors}>{chats.map(chat => {
      const current = chat.chatId === session.chatId;
      const queued = session.queue.find(item => (item.chatId ?? 'legacy') === chat.chatId);
      const status = chat.drafts ? 'review_changes' : queued ? queued.error || 'queued'
        : chat.text || chat.transcript || chat.stylePrompt || chat.attached.length ? 'chat_draft' : null;
      const desc = [chat.updatedAt && clock.dateTime(chat.updatedAt, getLocale(lang)), status && copy(status)]
        .filter(Boolean).join(' · ');
      const label = chatTitle(chat)?.slice(0, 100) || copy('history');
      return <SettingsRow key={chat.chatId} themeColors={themeColors} label={label} desc={desc}
        icon={current ? Check : ChatCircle} accessibilityState={{ selected: current }}
        accessibilityLabel={[label, desc].filter(Boolean).join(', ')} disabled={loading} onPress={() => open(chat)} />;
    })}</SettingsGroup>}
  </View>;
}

export default function AssistantConversation({
  uid, scheduleId, session, sending, reviewPosition, undoButton, lang, themeColors, scheduleNames, onRepeat, repeatLabel, validate,
  agentState, visible, onShowClass, onShowTasks, onPlanWeek, onRetry, onReview, onReopen, children,
}) {
  const [pages, setPages] = useState([]);
  const older = pages.at(-1)?.page === session.archive ? pages : [];
  const [loading, setLoading] = useState(null);
  const next = older.length ? older[0].page - 1 : session.archive;
  const loadMore = async () => {
    setLoading('loading');
    try {
      const turns = await loadAssistantPage(uid, scheduleId, next, session.chatId);
      setPages([{ page: next, turns }, ...older]);
      setLoading(null);
    } catch {
      setLoading('failed');
    }
  };
  const queued = new Map(session.queue.map(item => [item.id, item]));
  const reviews = new Set(session.reviews.map(item => item.requestId));
  const turns = [...older.flatMap(item => item.turns), ...session.turns];
  const draft = session.drafts?.length === 1 && session.drafts[0];
  const ready = draft?.operation !== 'addClass' ? 'ready' : !draft.date ? 'ask_class_day'
    : !draft.start ? 'ask_class_time' : 'ready';
  // A retry can be processing an earlier message while newer ones wait.
  const speaker = sending || turns.at(-1)?.id;
  return <>
    {next > 0 && <AppButton variant="ghost" themeColors={themeColors} loading={loading === 'loading'}
      label={t(loading === 'failed' ? 'task_assistant.retry_earlier' : 'task_assistant.earlier', lang)} onPress={loadMore} />}
    {turns.map(turn => {
      const item = queued.get(turn.id);
      const active = session.requestId === turn.id;
      const waiting = reviews.has(turn.id);
      const waitingForQuota = item?.error === 'exhausted' && item.retryAt;
      const error = waitingForQuota ? null : item?.error || (turn.status === 'rejected' && 'rejected');
      const status = waitingForQuota ? 'queued_limit' : item ? error || (item.id === sending ? 'sending' : 'queued') : turn.status;
      const markState = error ? 'error' : status === 'sending' ? 'thinking'
        : item ? 'queued' : agentState === 'listening' ? 'listening' : 'idle';
      const message = status === 'empty' ? 'no_changes' : status === 'paused' ? 'paused_request' : status;
      const target = scheduleNames?.(turn.scheduleIds || [scheduleId]);
      return <View key={turn.id} style={styles.turn} onLayout={active ? event => {
        reviewPosition.current = { id: turn.id, y: event.nativeEvent.layout.y };
      } : undefined}>
        {!!target && <Text style={[TYPE.caption, styles.target, { color: themeColors.textColor2 }]}>{target}</Text>}
        {turn.messages.map((text, index) => <Message key={index} {...{ text, lang, themeColors, repeatLabel }}
          files={turn.files?.filter(file => file.message === index)}
          onRepeat={onRepeat && !validate(text) ? onRepeat : null} />)}
        {!!(status || turn.results?.length || active || waiting) && <View style={error && turn.id !== speaker ? styles.reply : styles.spoken}>
          {turn.id === speaker
            ? visible && <AssistantMark size={32} themeColors={themeColors} state={markState} />
            : !!error && <WarningCircle size={19} weight="fill" color={themeColors.dangerColor} />}
          <View style={[styles.flex, styles.answer]}>
            {!!turn.sourceId && !turn.clarification && <Text style={[TYPE.caption, { color: themeColors.textColor2 }]}>
              {t(turn.files?.length ? 'task_assistant.chat_copy_no_files' : 'task_assistant.chat_copy', lang)}
            </Text>}
            {turn.results?.map((result, index) => <View key={index}>
              <SavedChanges {...{ result, lang, themeColors, onShowClass, onShowTasks, onPlanWeek }} />
              {undoButton && result.firstCreatedId === session.batch[0].id && undoButton}
            </View>)}
            {!!status && <Text accessibilityLiveRegion="polite" style={[TYPE.body, { color: themeColors.textColor }]}>
              {t('task_assistant.' + message, turn.language || lang)}
            </Text>}
            {onRetry && (isAssistantInterrupted(error) || error === 'invalid' || error === 'busy' || error === 'paused')
              && <AppButton themeColors={themeColors} variant="tinted" style={styles.toggle}
                label={t('common.retry', lang)} onPress={() => onRetry(item.id)} />}
            {waiting && <AppButton themeColors={themeColors} variant="tinted" style={styles.toggle}
              label={t('task_assistant.review_changes', lang)} onPress={() => onReview(turn.id)} />}
            {!!turn.reply && !active && !waiting && status !== 'revised' && <AppButton themeColors={themeColors} variant="tinted" icon={Copy}
              style={styles.toggle} label={t('task_assistant.reopen_reply', lang)} disabled={!onReopen}
              onPress={() => onReopen(turn)} />}
            {active && <Text accessibilityLiveRegion="polite" style={[TYPE.body, { color: themeColors.textColor }]}>
              {t('task_assistant.' + ready, lang)}
            </Text>}
          </View>
        </View>}
        {active && children}
      </View>;
    })}
  </>;
}

const styles = StyleSheet.create({
  turn: { gap: SPACE.xs },
  target: { textAlign: 'right', paddingHorizontal: SPACE.xs },
  bubble: { maxWidth: '88%', alignSelf: 'flex-end', padding: SPACE.md, gap: SPACE.xs, borderRadius: RADIUS.surface,
    borderBottomRightRadius: RADIUS.small },
  actions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end' },
  flex: { flexShrink: 1, minWidth: 0 },
  reply: { flexDirection: 'row', gap: SPACE.sm, alignItems: 'flex-start' },
  spoken: { gap: SPACE.xs, alignItems: 'flex-start' },
  answer: { gap: SPACE.sm, flexGrow: 1 },
  changeTitle: { flexDirection: 'row', gap: SPACE.sm, alignItems: 'center' },
  details: { gap: SPACE.xs },
  toggle: { alignSelf: 'flex-start', maxWidth: '100%' },
  changes: { padding: SPACE.md, borderRadius: RADIUS.card, gap: SPACE.md },
});
