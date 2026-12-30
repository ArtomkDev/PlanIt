import React, { useEffect, useRef, useState } from 'react';
import { Animated, AppState, Modal, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import AppButton from '../../../../components/ui/AppButton';
import { DialogScrim, getDialogMotionStyle } from '../../../../components/ui/DialogCard';
import { DURATION, EXIT_DURATION } from '../../../../config/motion';
import { SPACE, SURFACE, TYPE } from '../../../../config/uiTokens';
import { useIsAppDialogVisible } from '../../../../context/AppDialogContext';
import useAppTheme from '../../../../hooks/useAppTheme';
import usePresence from '../../../../hooks/usePresence';
import useReducedMotionPreference from '../../../../hooks/useReducedMotionPreference';
import { requestPremiumAccess } from '../../../../services/accountAccessService';
import { getLocale, t } from '../../../../utils/i18n';
import OrbitCatch from './OrbitCatch';

function useWelcomeActive() {
  const [active, setActive] = useState(AppState.currentState === 'active');
  const focused = useIsFocused();

  useEffect(() => {
    const listener = AppState.addEventListener('change', state => setActive(state === 'active'));
    return () => listener.remove();
  }, []);

  return active && focused;
}

function useWelcomeReceipt(uid, id, ready) {
  const [receipt, setReceipt] = useState(null);
  const reservation = useRef(null);
  const dialogVisible = useIsAppDialogVisible();
  const available = ready && !dialogVisible;

  useEffect(() => {
    if (!available || receipt) return;
    let cancelled = false;
    let timer;
    async function reserve() {
      try {
        // The server holds a grant for 60s. Reuse it across checkout refreshes and focus changes.
        const now = Date.now();
        if (!reservation.current || reservation.current.expires <= now) {
          reservation.current = {
            expires: now + 60000,
            request: requestPremiumAccess(uid, 'reserveOrbitWelcome', id),
          };
        }
        const result = await reservation.current.request;
        if (cancelled) return;
        reservation.current = null;
        if (result.receipt) setReceipt(result.receipt);
        else if (result.retryAfterMs) timer = setTimeout(reserve, result.retryAfterMs + 250);
      } catch (error) {
        if (cancelled) return;
        reservation.current = null;
        if (error.message !== 'account_changed' && ![401, 403].includes(error.status)) {
          timer = setTimeout(reserve, 30000);
        }
      }
    }
    reserve();
    return () => { cancelled = true; clearTimeout(timer); };
  }, [uid, id, available, receipt]);
  return receipt;
}

function accessSummary(account, lang) {
  const end = account.savedOrbitDays > 0 && account.subscriptionUntil > Date.now()
    ? account.subscriptionUntil : account.premiumUntil;
  if (end === 'lifetime') return t('premium.lifetime', lang);
  const date = new Date(end).toLocaleDateString(getLocale(lang), { year: 'numeric', month: 'long', day: 'numeric' });
  if (account.subscriptionUntil === end) {
    if (account.subscriptionStore === 'planit_dev') {
      return t(account.renewing ? 'premium.dev_renewing' : 'premium.dev_until', lang, { date });
    }
    return t(account.renewing ? 'premium.renews' : 'premium.subscription_until', lang, { date });
  }
  return t(account.trialUntil === end ? 'premium.trial_until' : 'premium.until', lang, { date });
}

export default function OrbitWelcome({ uid, account, lang, ready }) {
  const active = useWelcomeActive();
  const reduced = useReducedMotionPreference();
  const receipt = useWelcomeReceipt(uid, account.orbitWelcomeId, ready && active);
  const [presented, setPresented] = useState(false);

  // A reservation alone isn't proof that the OS actually presented the modal.
  useEffect(() => {
    if (!presented) return;
    let cancelled = false;
    let timer;
    async function confirm(attempt) {
      try {
        await requestPremiumAccess(uid, 'confirmOrbitWelcome', receipt);
      } catch (error) {
        if (!cancelled && attempt < 3 && error.message !== 'account_changed') {
          timer = setTimeout(() => confirm(attempt + 1), 3000 * attempt);
        }
      }
    }
    confirm(1);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [presented, uid, receipt]);

  if (!receipt) return null;
  return <WelcomeDialog lang={lang} active={active} reduced={reduced} detail={accessSummary(account, lang)}
    onPresented={() => setPresented(true)} />;
}

export function OrbitWelcomePreview({ lang, reduced, onClose }) {
  const active = useWelcomeActive();
  return <WelcomeDialog lang={lang} active={active} reduced={reduced}
    detail={t('premium.dev_preview_detail', lang)} onClosed={onClose} />;
}

function WelcomeDialog({ lang, active, reduced, detail, onPresented, onClosed }) {
  const { colors } = useAppTheme();
  const { width } = useWindowDimensions();
  const [started, setStarted] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const { mounted, progress } = usePresence(!dismissed, {
    enterDuration: DURATION.page, exitDuration: EXIT_DURATION.slow, reduceMotion: reduced,
  });

  useEffect(() => {
    if (!mounted) onClosed?.();
  }, [mounted, onClosed]);

  if (!mounted) return null;
  const show = () => {
    setStarted(true);
    onPresented?.();
  };
  const dismiss = () => setDismissed(true);
  const title = t('premium.activated', lang);
  return <Modal transparent visible hardwareAccelerated animationType="none" onShow={show} onRequestClose={dismiss}
    statusBarTranslucent navigationBarTranslucent>
    <View style={styles.root}>
      <DialogScrim progress={progress} color={colors.scrimColor} onPress={dismiss} />
      <Animated.View style={[styles.frame, getDialogMotionStyle(progress, reduced)]}>
        <OrbitCatch started={started && !dismissed} active={active} reduced={reduced} lang={lang} title={title}>
          <ScrollView bounces={false} style={styles.scroll}>
            <View style={styles.copy}>
              <Text style={[styles.title, width < 360 && styles.smallTitle]} accessibilityRole="header">{title}</Text>
              <Text style={styles.detail}>{detail}</Text>
            </View>
          </ScrollView>
          <View style={styles.footer}>
            <AppButton fullWidth size="lg" color="#8DEBD3" label={t('common.done', lang)} themeColors={colors} onPress={dismiss} />
          </View>
        </OrbitCatch>
      </Animated.View>
    </View>
  </Modal>;
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingVertical: SPACE.md, paddingHorizontal: SPACE.xl },
  frame: { width: '100%', maxWidth: SURFACE.dialogWidth.sm, maxHeight: '90%' },
  scroll: { flexGrow: 0, flexShrink: 1 },
  copy: { paddingHorizontal: SPACE.xl, paddingTop: SPACE.sm, gap: SPACE.sm },
  title: { ...TYPE.display, color: '#FFFFFF', textAlign: 'center' },
  smallTitle: { fontSize: 22, lineHeight: 28 },
  detail: { ...TYPE.body, color: '#DEDCF6', textAlign: 'center' },
  footer: { paddingHorizontal: SPACE.xl, paddingVertical: SPACE.lg },
});
