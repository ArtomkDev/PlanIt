import React, { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import { Bell, CheckSquare } from 'phosphor-react-native';
import ReminderTimeOptions from './ReminderTimeOptions';
import SettingsGroup from './ui/SettingsKit/SettingsGroup';
import SettingsRow from './ui/SettingsKit/SettingsRow';
import AppSwitch from './ui/AppSwitch';
import { t } from '../utils/i18n';
import { triggerHaptic } from '../utils/haptics';
import { getDefaultReminder, normalizeReminder } from '../utils/reminderSettings';
import { formatAutoReminder, formatReminderTime } from '../utils/scheduleDisplay';
import { TASK_AUTO_LINK_MODES, getTaskAutoLinkMode } from '../utils/taskLessonLinking';
import { NOTIFICATION_TYPES } from '../config/notificationTypes';
import { useScheduleData } from '../context/ScheduleProvider';
import useNotificationAccess from '../hooks/useNotificationAccess';

export default function SchedulePreferencesEditor({ value, onChange, themeColors, lang, active = true, reminderOpen = false }) {
  const { guest, global } = useScheduleData();
  const { enableNotifications } = useNotificationAccess();
  const [expanded, setExpanded] = useState(reminderOpen);
  useEffect(() => {
    if (reminderOpen) setExpanded(true);
  }, [reminderOpen]);
  const reminder = normalizeReminder(value.reminder);
  const autoLabel = formatAutoReminder(getDefaultReminder(global?.notificationPreferences), lang);
  const nextLesson = getTaskAutoLinkMode(value) === TASK_AUTO_LINK_MODES.NEXT_SAME;
  const changeReminder = (nextReminder) => {
    onChange(prev => {
      const next = { ...prev };
      if (nextReminder) next.reminder = nextReminder;
      else delete next.reminder;
      return next;
    });
  };
  const changeAutoLink = (enabled) => {
    triggerHaptic(enabled ? 'toggleOn' : 'toggleOff');
    onChange(prev => ({ ...prev, taskAutoLinkMode: enabled ? TASK_AUTO_LINK_MODES.NEXT_SAME : TASK_AUTO_LINK_MODES.SELECTED }));
  };
  return (
    <SettingsGroup themeColors={themeColors}>
      <SettingsRow label={t('schedule.reminders.title', lang)}
        value={reminder ? formatReminderTime(reminder, lang) : autoLabel}
        desc={Platform.OS === 'web' ? t(guest ? 'schedule.reminders.web_guest_hint' : 'schedule.reminders.web_hint', lang) : undefined}
        icon={Bell} themeColors={themeColors} onPress={() => setExpanded(!expanded)} accessibilityState={{ expanded }} aria-expanded={expanded} />
      {expanded && (
        <ReminderTimeOptions
          key={value.id}
          reminder={reminder}
          autoLabel={autoLabel}
          onChange={changeReminder}
          requestAccess={() => enableNotifications(NOTIFICATION_TYPES.LESSON_REMINDER)}
          active={active}
          themeColors={themeColors}
          lang={lang}
        />
      )}
      <SettingsRow label={t('settings.schedule_editor.task_auto_link', lang)} desc={t('settings.schedule_editor.task_auto_link_hint', lang)}
        icon={CheckSquare} themeColors={themeColors} showCaret={false} skipHaptic accessibilityRole="switch"
        accessibilityState={{ checked: nextLesson }} aria-checked={nextLesson} rightContentPointerEvents="none" onPress={() => changeAutoLink(!nextLesson)}
        rightContent={<AppSwitch accessibilityLabel={t('settings.schedule_editor.task_auto_link', lang)} value={nextLesson}
          onValueChange={changeAutoLink} themeColors={themeColors} interactive={false} />} />
    </SettingsGroup>
  );
}
