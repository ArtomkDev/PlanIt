import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { ACCOUNT_REAUTH_MAX_AGE_MS } from '../auth/authServices';
import { auth } from '../config/firebase';
import { t } from '../utils/i18n';
import { useAppDialog } from './AppDialogContext';
import { useScheduleActions } from './ScheduleProvider';

const OwnerSessionContext = createContext(null);
export const useOwnerSession = () => useContext(OwnerSessionContext);

// Persist only the sign-in time for logout across restarts. The lookup ticket stays in memory.
const storageKey = 'planit.ownerSession';

async function readSession(uid) {
  try {
    const saved = await (Platform.OS === 'web' ? window.sessionStorage : AsyncStorage).getItem(storageKey);
    if (!saved?.startsWith(uid + ':')) return null;
    const time = Number(saved.slice(uid.length + 1));
    return Number.isSafeInteger(time) && time > 0 ? time : null;
  } catch {
    return null;
  }
}

async function rememberSession(uid, time) {
  try {
    const storage = Platform.OS === 'web' ? window.sessionStorage : AsyncStorage;
    if (time) await storage.setItem(storageKey, uid + ':' + time);
    else await storage.removeItem(storageKey);
  } catch {
    // Storage may be unavailable. The in-memory timer still applies.
  }
}

async function signInTime(user) {
  const { claims } = await user.getIdTokenResult();
  if (!Number.isInteger(claims.auth_time) || claims.auth_time <= 0) throw new Error('invalid_auth_time');
  return claims.auth_time * 1000;
}

export function OwnerSessionProvider({ user, lang, children }) {
  if (!user) return children;
  return <SignedInSession key={user.uid} user={user} lang={lang}>{children}</SignedInSession>;
}

function SignedInSession({ user, lang, children }) {
  const { safeLogout } = useScheduleActions();
  const dialog = useAppDialog();
  const [signedInAt, setSignedInAt] = useState(null);
  const [ending, setEnding] = useState(false);
  const signingOut = useRef(false);
  const expiresAt = signedInAt && signedInAt + ACCOUNT_REAUTH_MAX_AGE_MS;

  useEffect(() => {
    let mounted = true;
    readSession(user.uid).then(saved => {
      if (mounted && saved) setSignedInAt(current => current ?? saved);
    });
    return () => { mounted = false; };
  }, [user.uid]);

  const begin = useCallback(async (uid, signal) => {
    if (uid !== user.uid || auth.currentUser !== user || signingOut.current) return false;
    const time = await signInTime(user);
    if (signal?.aborted || auth.currentUser !== user || signingOut.current) return false;
    rememberSession(uid, time);
    setSignedInAt(time);
    return time + ACCOUNT_REAUTH_MAX_AGE_MS > Date.now();
  }, [user]);

  const expire = useCallback(async () => {
    if (!signedInAt || signingOut.current || auth.currentUser !== user) return;
    signingOut.current = true;
    setEnding(true);
    try {
      // A fresh sign-in in another tab can replace the token on the same Firebase user.
      const currentSignIn = await signInTime(user);
      if (auth.currentUser !== user) return;
      if (currentSignIn === signedInAt && await safeLogout() === false) {
        throw new Error('logout_incomplete');
      }
      rememberSession(user.uid, null);
    } catch {
      if (auth.currentUser === user) {
        dialog.alert({ title: t('common.error', lang), message: t('settings.alerts.logout_error', lang) });
      }
    } finally {
      setSignedInAt(null);
      signingOut.current = false;
      setEnding(false);
    }
  }, [user, signedInAt, safeLogout, dialog, lang]);

  useEffect(() => {
    if (!expiresAt) return;
    let timer;
    const check = () => {
      clearTimeout(timer);
      const remaining = expiresAt - Date.now();
      if (remaining <= 0) expire();
      else timer = setTimeout(check, Math.min(remaining, ACCOUNT_REAUTH_MAX_AGE_MS));
    };
    check();
    if (Platform.OS !== 'web') {
      const subscription = AppState.addEventListener('change', state => {
        if (state === 'active') check();
      });
      return () => {
        clearTimeout(timer);
        subscription.remove();
      };
    }
    document.addEventListener('visibilitychange', check);
    window.addEventListener('pageshow', check);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('pageshow', check);
    };
  }, [expiresAt, expire]);

  const value = useMemo(() => ({ begin, expire, expiresAt, ending }), [begin, expire, expiresAt, ending]);
  return <OwnerSessionContext.Provider value={value}>{children}</OwnerSessionContext.Provider>;
}
