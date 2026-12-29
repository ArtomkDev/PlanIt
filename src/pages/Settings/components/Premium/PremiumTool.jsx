import React, { useEffect } from 'react';
import { CommonActions } from '@react-navigation/native';
import { useScheduleData } from '../../../../context/ScheduleProvider';
import useAppTheme from '../../../../hooks/useAppTheme';
import { useAccountAccess } from '../../AccountAccessContext';

export default function PremiumTool({ route, navigation }) {
  const { lang } = useScheduleData();
  const { colors } = useAppTheme();
  const { isPremium, account, retry } = useAccountAccess();
  const fromTasks = route.params?.fromTasks === true;
  const returnTab = fromTasks ? 'TasksTab' : route.params?.fromSchedule === true ? 'ScheduleTab' : null;
  useEffect(() => {
    if (!returnTab) return;
    const tabs = navigation.getParent();
    const removeBack = navigation.addListener('beforeRemove', ({ data }) => {
      if (!navigation.isFocused() || !['GO_BACK', 'POP'].includes(data.action.type)) return;
      const state = tabs.getState();
      const previous = state.history?.at(-2);
      if (previous && state.routes.some(tab => tab.key === previous.key && tab.name === returnTab)) {
        tabs.dispatch({ ...CommonActions.goBack(), target: state.key });
      } else tabs.navigate(returnTab);
    });
    // A tab switch or closing the settings dialog can bypass the stack's Back action.
    const removeBlur = tabs.addListener('blur', () => {
      const stack = navigation.getState();
      if (stack.index > 0 && stack.routes[stack.index].key === route.key) navigation.pop();
    });
    return () => {
      removeBack();
      removeBlur();
    };
  }, [returnTab, navigation, route.key]);

  const shared = {
    lang, themeColors: colors, isPremium,
    onShowPremium: () => returnTab ? navigation.navigate('Premium') : navigation.popTo('Premium'),
  };
  if (route.name === 'WeeklyPlanner') {
    const WeeklyPlanner = require('./WeeklyPlanner').default;
    return <WeeklyPlanner {...shared} trialAvailable={account?.trialAvailable} freePlanId={account?.freePlanId} freePlanResetAt={account?.freePlanResetAt} refreshAccess={retry}
      scheduleIds={fromTasks ? route.params.scheduleIds : undefined} />;
  }

  const TaskAssistant = require('./TaskAssistant').default;
  return <TaskAssistant {...shared} scheduleId={typeof route.params?.scheduleId === 'string' ? route.params.scheduleId : undefined}
    createRequest={typeof route.params?.createRequest === 'number' ? route.params.createRequest : undefined}
    onCreateHandled={() => navigation.setParams({ createRequest: undefined })}
    onShowClass={lessonRef => navigation.getParent().navigate('ScheduleTab', {
      lessonViewIntent: { requestId: 'assistant-' + Date.now(), scheduleId: lessonRef.scheduleId, lessonRef },
    })}
    onShowTasks={() => fromTasks ? navigation.goBack() : navigation.getParent().navigate('TasksTab')}
    onPlanWeek={scheduleId => fromTasks
      ? navigation.replace('WeeklyPlanner', { fromTasks: true, scheduleIds: [scheduleId] })
      : navigation.navigate('WeeklyPlanner')} />;
}
