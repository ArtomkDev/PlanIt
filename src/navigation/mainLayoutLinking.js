import { orbitEnabled } from '../config/storeEdition.cjs';
import { parseWidgetLessonIntent } from '../widgets/widgetLinking';

let legacyLessonSequence = 0;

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
          alias: [{
            path: 'lesson-view/:lessonViewIntent',
            parse: {
              lessonViewIntent: legacyLessonId => ({ legacyLessonId, requestId: `legacy-lesson-${++legacyLessonSequence}` }),
            },
          }],
        },
        // Sign-in alerts open the device list, where an unknown session can be signed out.
        SettingsTab: {
          path: 'settings',
          initialRouteName: 'SettingsOverview',
          screens: {
            SettingsOverview: '',
            DeviceManagement: 'devices',
            ...(orbitEnabled && { Premium: 'orbit', WeeklyPlanner: 'premium/planner' }),
            SharedScheduleDetails: 'shared/:code',
          },
        },
      },
    },
  },
};
