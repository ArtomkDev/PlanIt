import React, { useEffect, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useAppDialog } from '../../../../context/AppDialogContext';
import { getLocale, t } from '../../../../utils/i18n';
import { useAccountAccess } from '../../AccountAccessContext';

export default function PremiumNotice({ uid, lang, canWelcome }) {
  const { account, notice, isPremium, checkingAccess } = useAccountAccess();
  const dialog = useAppDialog();
  const shown = useRef(null);
  const grant = isPremium && account?.orbitWelcomeId ? account : null;
  const [welcome, setWelcome] = useState(grant);
  // A refresh may temporarily clear access, or return without the already confirmed event.
  useEffect(() => {
    if (grant || (!checkingAccess && !isPremium)) setWelcome(grant);
  }, [grant, checkingAccess, isPremium]);
  const until = notice === 'trial_warning' ? account?.trialUntil : account?.graceUntil;
  useEffect(() => {
    if (!notice) return;
    const key = 'planit_premium_notice:' + uid;
    const event = notice + ':' + (until ?? Math.floor(Date.now() / 86400000));
    if (shown.current === event) return;
    let current = true;
    AsyncStorage.getItem(key).catch(() => null).then(previous => {
      if (!current || previous === event) return;
      shown.current = event;
      const message = (notice === 'payment_issue' || notice === 'web_payment_issue') && until
        ? t('premium.grace', lang, { date: new Date(until).toLocaleDateString(getLocale(lang)) })
        : t('premium.' + notice, lang);
      dialog.alert({ title: t('premium.title', lang), message });
      // In-memory deduplication still works when device storage is full.
      AsyncStorage.setItem(key, event).catch(() => {});
    });
    return () => { current = false; };
  }, [dialog, lang, notice, uid, until]);
  const event = grant ?? welcome;
  if (!event || (!isPremium && !checkingAccess)) return null;
  const OrbitWelcome = require('./OrbitWelcome').default;
  return <OrbitWelcome key={event.orbitWelcomeId} uid={uid} account={event} lang={lang}
    ready={!!grant && canWelcome && !checkingAccess} />;
}
