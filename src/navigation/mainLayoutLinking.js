import { orbitEnabled } from '../config/storeEdition.cjs';
import { parseWidgetLessonIntent } from '../widgets/widgetLinking';

export default {
  path: '',
  alias: ['*'],
  screens: {
    Tabs: {
      path: '',
      screens: {
        TasksTab: 'tasks',
        AssistantTab: { path: 'assistant', alias: ['settings/assistant'] },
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
            ...(orbitEnabled && { WeeklyPlanner: 'premium/planner' }),
            SharedScheduleDetails: 'shared/:code',
          },
        },
      },
    },
  },
};
