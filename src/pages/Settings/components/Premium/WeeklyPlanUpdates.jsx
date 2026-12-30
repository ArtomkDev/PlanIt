import { useEffect } from 'react';
import { AppState } from 'react-native';
import { useScheduleActions, useScheduleData } from '../../../../context/ScheduleProvider';
import { normalizeWeeklyPlan } from '../../../../services/weeklyPlanStorage';
import { withStartingWeekFallback } from '../../../../utils/scheduleRecordMerge';
import { normalizeScheduleDate } from '../../../../utils/scheduleTime';
import { replanWeek } from '../../../../utils/weeklyPlanner';
import { useAccountAccess } from '../../AccountAccessContext';

export default function WeeklyPlanUpdates() {
  const { global, schedules, isLoading } = useScheduleData();
  const { setGlobalDraft } = useScheduleActions();
  const { isPremium } = useAccountAccess();
  const plan = global?.weeklyPlan;
  const startingWeek = global?.starting_week;

  useEffect(() => {
    if (!isPremium || isLoading || !plan?.options?.auto) return;
    let current;
    try {
      current = normalizeWeeklyPlan(plan);
    } catch {
      // Leave a malformed cloud plan untouched for recovery on the planner screen.
      return;
    }
    if (!current.options?.auto || !current.durations) return;
    const sources = schedules.map(item => withStartingWeekFallback(item, { starting_week: startingWeek }));
    let timer;
    const refresh = () => {
      clearTimeout(timer);
      const now = Date.now();
      const next = replanWeek(sources, current, now);
      if (next !== current) {
        setGlobalDraft(previous => previous.weeklyPlan === plan ? { ...previous, weeklyPlan: next } : previous);
        return;
      }
      const tomorrow = normalizeScheduleDate(now);
      tomorrow.setDate(tomorrow.getDate() + 1);
      let wakeAt = tomorrow.getTime();
      for (const block of current.blocks) {
        if (!block.pinned && !block.done && block.end > now && block.end < wakeAt) wakeAt = block.end;
      }
      timer = setTimeout(refresh, wakeAt - now + 1);
    };
    timer = setTimeout(refresh, 250);
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') refresh();
    });
    return () => {
      clearTimeout(timer);
      subscription.remove();
    };
  }, [plan, startingWeek, schedules, setGlobalDraft, isLoading, isPremium]);
  return null;
}
