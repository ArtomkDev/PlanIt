import { parseWidgetLessonIntent } from '../widgets/widgetLinking';

export default {
  path: '',
  alias: ['*'],
  screens: {
    Tabs: {
      path: '',
      screens: {
        ScheduleTab: {
          path: 'widget/lesson',
          parse: { lessonViewIntent: parseWidgetLessonIntent },
        },
        // Sign-in alerts open the device list, where an unknown session can be signed out.
        SettingsTab: {
          path: 'settings',
          initialRouteName: 'SettingsOverview',
          screens: {
            SettingsOverview: '',
            DeviceManagement: 'devices',
          },
        },
      },
    },
  },
};
