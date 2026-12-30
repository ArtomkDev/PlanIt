const omitFromUrl = () => undefined;

export default {
  path: '',
  screens: {
    Onboarding: 'welcome',
    Tabs: {
      path: '',
      screens: {
        ScheduleTab: {
          path: '',
          stringify: { lessonViewIntent: omitFromUrl, createRequest: omitFromUrl },
        },
        TasksTab: {
          path: 'tasks',
          stringify: { createTaskIntent: omitFromUrl, createRequest: omitFromUrl },
        },
        AssistantTab: {
          path: 'assistant',
          stringify: { voiceRequest: omitFromUrl, createRequest: omitFromUrl, scheduleId: omitFromUrl },
        },
        SettingsTab: {
          path: 'settings',
          initialRouteName: 'SettingsOverview',
          screens: {
            SettingsOverview: '',
            ScheduleSwitcher: 'schedules',
            ScheduleEditorScreen: 'schedule/:scheduleId?',
            Theme: 'theme',
            Navigation: 'navigation',
            Language: 'language',
            General: 'general',
            KeyboardShortcuts: 'keyboard',
            ResetDB: 'reset',
            AboutApp: 'about',
            Diagnostics: 'about/diagnostics',
            LegalDocument: 'legal/:documentType',
            DeviceManagement: 'devices',
            NotificationsScreen: 'notifications',
            FileLibrary: 'files',
            AccountSettings: 'account',
            Premium: { path: 'orbit', alias: ['premium'], stringify: { giftId: omitFromUrl } },
            WeeklyPlanner: {
              path: 'orbit/planner',
              alias: ['premium/planner'],
              stringify: { fromSchedule: omitFromUrl, fromTasks: omitFromUrl, scheduleIds: omitFromUrl },
            },
            TaskAssistant: {
              path: 'orbit/assistant',
              alias: ['premium/assistant'],
              stringify: { fromSchedule: omitFromUrl, fromTasks: omitFromUrl, scheduleId: omitFromUrl, createRequest: omitFromUrl },
            },
            Administration: 'admin',
            DeleteAccount: 'account/delete',
            ChangeName: 'account/name',
            ChangeEmail: 'account/email',
            ChangePassword: 'account/password',
            SharedSchedulesManager: 'shared',
            SharedScheduleDetails: 'shared/:code',
          },
        },
      },
    },
  },
};
