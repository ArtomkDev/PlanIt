import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { isWinterSeason, winterMode } from '../config/winter';
import { usePlannerClock } from '../utils/plannerClock';

export default function useWinterSeason() {
  const frozenAt = usePlannerClock();
  const [available, setAvailable] = useState(() => isWinterSeason(new Date()));

  useEffect(() => {
    if (frozenAt != null || winterMode !== 'auto') return undefined;
    let timer;
    const refresh = () => {
      clearTimeout(timer);
      if (AppState.currentState !== 'active') return;
      const now = new Date();
      setAvailable(isWinterSeason(now));
      const midnight = new Date(now).setHours(24, 0, 0, 0);
      timer = setTimeout(refresh, midnight - now.getTime());
    };
    refresh();
    const subscription = AppState.addEventListener('change', refresh);
    return () => {
      clearTimeout(timer);
      subscription.remove();
    };
  }, [frozenAt]);

  return frozenAt == null ? available : isWinterSeason(new Date(frozenAt));
}
