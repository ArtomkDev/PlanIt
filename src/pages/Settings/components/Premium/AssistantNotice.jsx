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
  const count = (session?.drafts ? 1 + session.reviews.length : 0)
    + (session?.chats?.reduce((total, chat) => total + (chat.drafts ? 1 + chat.reviews.length : 0), 0) || 0)
    + (session?.queue.filter(item => item.error && !item.retryAt).length || 0);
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
