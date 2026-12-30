import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import NetInfo from '@react-native-community/netinfo';

// A brief drop while switching between Wi-Fi and mobile data is not an outage.
const DISCONNECTED_CONFIRM_MS = 1500;
const UNREACHABLE_CONFIRM_MS = 3000;
// Returning sooner than this with a healthy last reading needs no new probe.
const RECHECK_AFTER_AWAY_MS = 60000;

export const readConnectivity = (state) => {
  if (state?.isConnected === false) return 'disconnected';
  if (state?.isConnected !== true) return 'unknown';
  if (state.isInternetReachable === false) return 'unreachable';
  return state.isInternetReachable === true ? 'online' : 'unknown';
};

const isOffline = status => status === 'disconnected' || status === 'unreachable';

// NetInfo keeps probing reachability while the app is in the background, where the OS cuts the
// request off and reports it as unreachable. Readings are therefore trusted only in the foreground,
// a failed probe is repeated once before it counts, and an outage must last before it is reported.
export default function useNetworkStatus() {
  const [isOnline, setIsOnline] = useState(true);

  useEffect(() => {
    let latest = null;
    let settled = false;
    let rechecked = false;
    let confirmTimer = null;
    let foreground = AppState.currentState !== 'background';
    let leftAt = foreground ? 0 : Date.now();

    const cancelConfirm = () => {
      clearTimeout(confirmTimer);
      confirmTimer = null;
    };
    const recheck = () => {
      rechecked = true;
      cancelConfirm();
      NetInfo.refresh().catch(() => {});
    };

    const apply = (state) => {
      latest = state;
      if (!foreground) return;
      const status = readConnectivity(state);
      if (status === 'online') {
        cancelConfirm();
        settled = true;
        rechecked = false;
        setIsOnline(true);
        return;
      }
      if (status === 'unknown') {
        cancelConfirm();
        return;
      }
      if (!settled && status === 'disconnected') {
        settled = true;
        setIsOnline(false);
        return;
      }
      if (status === 'unreachable' && !rechecked) {
        recheck();
        return;
      }
      if (confirmTimer) return;
      confirmTimer = setTimeout(() => {
        confirmTimer = null;
        if (!foreground || !isOffline(readConnectivity(latest))) return;
        settled = true;
        setIsOnline(false);
      }, status === 'disconnected' ? DISCONNECTED_CONFIRM_MS : UNREACHABLE_CONFIRM_MS);
    };

    const handleAppState = (nextState) => {
      const nextForeground = nextState !== 'background';
      if (nextForeground === foreground) return;
      foreground = nextForeground;
      if (!foreground) {
        cancelConfirm();
        leftAt = Date.now();
        return;
      }
      rechecked = false;
      if (readConnectivity(latest) === 'online') {
        apply(latest);
        if (Date.now() - leftAt < RECHECK_AFTER_AWAY_MS) return;
      }
      recheck();
    };

    const unsubscribe = NetInfo.addEventListener(apply);
    const subscription = AppState.addEventListener('change', handleAppState);
    return () => {
      // NetInfo can still deliver its initial async reading after unsubscribe.
      foreground = false;
      cancelConfirm();
      unsubscribe();
      subscription.remove();
    };
  }, []);

  return isOnline;
}
