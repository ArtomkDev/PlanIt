import { createContext, useContext } from 'react';

export const SettingsPresentationContext = createContext({ embedded: false, dialog: false, split: false });

export const useSettingsPresentation = () => useContext(SettingsPresentationContext);

// From the expanded class settings open as a dialog over the app; narrower windows give them the whole screen.
export const isSettingsDialog = (embedded, windowClass) => (
  !!embedded && (windowClass === 'expanded' || windowClass === 'large' || windowClass === 'xlarge')
);

// The tab the settings dialog was opened from stays visible behind it.
export const getSettingsBackdropTab = (state) => {
  const routeName = key => state?.routes?.find(route => route.key === key)?.name;
  const history = state?.history || [];
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const name = routeName(history[index].key);
    if (name && name !== 'SettingsTab') return name;
  }
  return 'ScheduleTab';
};

export const SETTINGS_PARENT_SECTIONS = Object.freeze({
  ChangeName: 'AccountSettings',
  ChangeEmail: 'AccountSettings',
  ChangePassword: 'AccountSettings',
  DeleteAccount: 'AccountSettings',
  WeeklyPlanner: 'Premium',
  TaskAssistant: 'Premium',
  LegalDocument: 'AboutApp',
  Diagnostics: 'AboutApp',
  SharedScheduleDetails: 'SharedSchedulesManager',
});

// A link or a window resize can leave either compact route open beside the settings menu.
export const getSettingsLayerRoute = name => name === 'Language' || name === 'Navigation' ? 'General' : name;

const SETTINGS_ROUTE_TITLE_KEYS = Object.freeze({
  Breaks: 'settings.menu.breaks.title',
  Weeks: 'settings.menu.weeks.title',
  StartWeek: 'settings.menu.start_date.title',
  ScheduleSwitcher: ['settings.menu.global_schedule.title', 'settings.layer.schedules'],
  Theme: ['settings.menu.themes.title', 'settings.layer.appearance'],
  Navigation: 'settings.menu.navigation.title',
  AppIcon: 'settings.menu.app_icon.title',
  Language: 'settings.menu.language.title',
  General: 'settings.layer.general',
  KeyboardShortcuts: 'settings.layer.keyboard',
  ResetDB: 'settings.menu.reset_db.title',
  DeviceManagement: 'settings.menu.devices.title',
  Diagnostics: 'settings.diagnostics.title',
  Premium: 'premium.title',
  WeeklyPlanner: 'weekly_planner.title',
  TaskAssistant: 'task_assistant.title',
  FileLibrary: 'settings.menu.files.title',
  NotificationsScreen: 'settings.notifications.settings_title',
  AccountSettings: 'settings.menu.account_settings.title',
  ChangeEmail: 'settings.account_settings.change_email_screen.title',
  ChangeName: 'settings.account_settings.change_name.title',
  ChangePassword: 'settings.account_settings.change_password.title',
  DeleteAccount: 'settings.account_settings.delete_screen.title',
});

export const getSettingsRouteTitleKey = (routeName, embedded = false) => {
  const key = SETTINGS_ROUTE_TITLE_KEYS[embedded ? getSettingsLayerRoute(routeName) : routeName];
  return Array.isArray(key) ? key[embedded ? 1 : 0] : key || null;
};
