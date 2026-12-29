import React, { useEffect } from 'react';
import { AppState, Platform } from 'react-native';
import { useScheduleData, useScheduleSync } from '../../../../context/ScheduleProvider';
import { withStartingWeekFallback } from '../../../../utils/scheduleRecordMerge';
import { useAccountAccess } from '../../AccountAccessContext';
import useAssistantSession from './useAssistantSession';

function Delivery({ uid, schedule, schedules, lang, enabled, onPending }) {
  const { session } = useAssistantSession(uid, schedule, lang, enabled, schedules);
  const pending = session?.queue.some(item => !item.error || item.retryAt);
  useEffect(() => {
    if (!pending || Platform.OS === 'web') return;
    const { scheduleAssistantDelivery } = require('../../../../services/taskAssistantBackground');
    if (!enabled || AppState.currentState === 'background') scheduleAssistantDelivery();
    const listener = AppState.addEventListener('change', state => {
      if (state === 'background') scheduleAssistantDelivery();
    });
    return () => listener.remove();
  }, [pending, enabled]);
  const pendingChats = new Set();
  if (session?.drafts) pendingChats.add(session.chatId ?? 'legacy');
  for (const chat of session?.chats || []) if (chat.drafts) pendingChats.add(chat.chatId);
  for (const item of session?.queue || []) if (item.error && !item.retryAt) pendingChats.add(item.chatId ?? 'legacy');
  const count = pendingChats.size;
  useEffect(() => {
    if (!count) return;
    onPending(uid, schedule.id, count);
    return () => onPending(uid, schedule.id, 0);
  }, [uid, schedule.id, count, onPending]);
  return null;
}

export default function AssistantNotice({ uid, schedules, lang, onPending }) {
  const { adult } = useAccountAccess();
  const { global, isLoading } = useScheduleData();
  const { isOnline } = useScheduleSync();
  const active = schedules.filter(item => !item.isDeleted && !item.liveCode).map(item => withStartingWeekFallback(item, global));
  return active.map(schedule => (
    <Delivery key={schedule.id} uid={uid} schedule={schedule} schedules={active}
      lang={lang} enabled={adult && isOnline && !isLoading} onPending={onPending} />
  ));
}
