import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AppState, Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useAnimatedRef } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ArrowRight, ArrowUp, CheckSquare, CreditCard, FileText, IdentificationCard, ListChecks, Prohibit, Receipt, Shapes, ShieldCheck, SquaresFour, Wallet } from 'phosphor-react-native';
import AppButton from '../../../../components/ui/AppButton';
import MorphingLoader from '../../../../components/ui/MorphingLoader';
import SettingsGroup from '../../../../components/ui/SettingsKit/SettingsGroup';
import SettingsRow from '../../../../components/ui/SettingsKit/SettingsRow';
import { getSettingsHeaderHeight } from '../../../../config/layoutMetrics';
import { CONTROL_HEIGHT, RADIUS, SPACE, TYPE } from '../../../../config/uiTokens';
import { useAppDialog } from '../../../../context/AppDialogContext';
import { useScheduleData } from '../../../../context/ScheduleProvider';
import useAppTheme from '../../../../hooks/useAppTheme';
import useGuestSignIn from '../../../../hooks/useGuestSignIn';
import { markOrbitGiftRead } from '../../../../hooks/useNotifications';
import useReducedMotionPreference from '../../../../hooks/useReducedMotionPreference';
import { useSettingsPresentation } from '../../../../layouts/SettingsPresentationContext';
import SettingsScreenLayout from '../../../../layouts/SettingsScreenLayout';
import { manageWebSubscription, platformStore, premiumSandboxEnabled, requestPremiumAccess, subscriptionManagementUrl, takeRefundReturn } from '../../../../services/accountAccessService';
import * as store from '../../../../services/premiumStore';
import { getLegalDocumentBrowserUrl } from '../../../../utils/legalDocumentLinks';
import { getLocale, t } from '../../../../utils/i18n';
import { describeOrbitGift } from '../../../../utils/orbitGifts';
import { validOrbitGiftId } from '../../../../../shared/orbitGiftContract.cjs';
import { useAccountAccess } from '../../AccountAccessContext';
import OrbitRefundSheet from './OrbitRefundSheet';
import { SleepingPlum } from './OrbitIllustrations';
import { ORBIT_BANNER_INSET, OrbitBenefits, OrbitHero, OrbitLogo, orbitColors } from './OrbitShowcase';
import { PlanComparison, PremiumDemo, PremiumDetails, PremiumUsage } from './PremiumDetails';

const WIDE_LAYOUT = 660;
const legalLabels = {
  terms: 'settings.about_screen.terms_of_use',
  privacy: 'settings.about_screen.privacy_policy',
  provider: 'settings.about_screen.provider_details',
};

function TestSubscription({ account, monthly, button, colors, lang, restored, busy, reduceMotion }) {
  const [expanded, setExpanded] = useState(false);
  const [preview, setPreview] = useState(false);
  const OrbitWelcomePreview = preview && require('./OrbitWelcome').OrbitWelcomePreview;
  const copy = key => t(`premium.${key}`, lang);
  const trial = account.trialUntil > Date.now();
  const manual = account.manualPremiumUntil === 'lifetime' || account.manualPremiumUntil > Date.now();
  const pending = account.devPendingUntil > Date.now();
  const hint = [TYPE.caption, styles.center, { color: colors.textColor2 }];
  return <View style={[styles.sandbox, { borderColor: colors.borderColor, backgroundColor: colors.backgroundColor2 }]}>
    <SettingsRow label={copy('dev_title')} themeColors={colors} accessibilityState={{ expanded }}
      showCaret={false} value={expanded ? '−' : '+'} onPress={() => setExpanded(value => !value)} />
    {expanded && <View style={styles.testActions}>
      <Text style={hint}>{copy('dev_hint')}</Text>
      {manual && <Text style={hint}>{copy('dev_manual')}</Text>}
      <AppButton fullWidth themeColors={colors} variant="secondary" label={copy('dev_preview')}
        disabled={busy || preview} onPress={() => setPreview(true)} />
      {OrbitWelcomePreview && <OrbitWelcomePreview lang={lang} reduced={reduceMotion} onClose={() => setPreview(false)} />}
      {(!manual || (monthly && account.savedOrbitDays > 0)) && (monthly ? button('devRenew', copy('dev_renew'), 'tinted')
        : button('devBuy', copy(pending ? 'dev_approve' : 'dev_buy'), 'tinted'))}
      {!manual && !monthly && (pending ? button('devDecline', copy('dev_decline'), 'secondary')
        : button('devPending', copy('dev_pending'), 'secondary'))}
      {monthly && account.renewing && button('devCancel', copy('dev_cancel'), 'secondary')}
      {monthly && !account.billingIssue && button('devGrace', copy('dev_grace'), 'secondary')}
      {monthly && button('devRefund', copy('dev_refund'), 'dangerSoft')}
      {button('devRestore', copy('dev_restore'), 'ghost')}
      {restored !== null && <Text accessibilityLiveRegion="polite" style={hint}>
        {copy(restored ? 'dev_restored' : 'dev_missing')}
      </Text>}
      {(monthly || trial) && button('devExpire', copy('dev_expire'), 'dangerSoft')}
      {!account.trialAvailable && button('devReset', copy('dev_reset'), 'dangerSoft')}
    </View>}
  </View>;
}

function AppleTestPurchase({ uid, copy, hint, lang, palette }) {
  const [price, setPrice] = useState(null);
  const [status, setStatus] = useState('loading');
  const [attempt, setAttempt] = useState(0);
  const processing = useRef(false);

  useEffect(() => {
    let active = true;
    store.appleTest.price(uid).then(value => {
      if (!active) return;
      setPrice(value);
      setStatus(value ? 'ready' : 'no_offer');
    }).catch(() => { if (active) setStatus('price_error'); });
    return () => { active = false; };
  }, [uid, attempt]);

  const purchase = async () => {
    if (processing.current || !price) return;
    processing.current = true;
    setStatus('processing');
    try {
      const result = await store.appleTest.purchase(uid, price);
      setStatus(result);
    } catch {
      setStatus('failed');
    } finally {
      processing.current = false;
    }
  };

  const canRetry = ['failed', 'unavailable', 'pending', 'no_offer', 'price_error'].includes(status);
  return <>
    <Text style={hint}>{copy('apple_test_hint')}</Text>
    {status === 'loading' && <MorphingLoader size={26} color={palette.textColor2} />}
    {['ready', 'cancelled', 'processing'].includes(status) && <AppButton themeColors={palette} fullWidth
      label={copy('apple_test_buy', { price })} loading={status === 'processing'} disabled={status === 'processing'}
      onPress={purchase} />}
    {(status === 'verified' || canRetry) &&
      <Text accessibilityLiveRegion="polite" style={hint}>{copy('apple_test_' + status)}</Text>}
    {canRetry && <AppButton themeColors={palette} fullWidth
      variant="tinted" label={t('common.retry', lang)} onPress={() => {
        setStatus('loading');
        setAttempt(value => value + 1);
      }} />}
  </>;
}

function OrbitGifts({ uid, account, giftId, colors, lang, busy, canActivate, waiting, onActivate, scrollRef, headerHeight, reduceMotion }) {
  const opened = useRef(null);
  const now = Date.now();
  const copy = (key, values) => t(`premium.${key}`, lang, values);
  const active = account?.giftUntil > now;
  const current = active && account.activeOrbitGift;
  const details = current && describeOrbitGift(current, lang, account.giftUntil);
  const gifts = Platform.OS === 'ios' ? [] : (account?.orbitGifts ?? []).filter(item => item.claimUntil > now);
  const selected = gifts.findIndex(gift => gift.id === giftId);
  if (selected > 0) gifts.unshift(...gifts.splice(selected, 1));
  const missing = giftId && account && selected < 0 && current?.id !== giftId;
  if (!active && !gifts.length && !missing) return null;

  const openGift = ({ nativeEvent }) => {
    if (!giftId || opened.current === giftId || !scrollRef.current) return;
    scrollRef.current.scrollTo({ y: Math.max(0, nativeEvent.layout.y - headerHeight), animated: !reduceMotion });
    if (missing) return;
    opened.current = giftId;
    markOrbitGiftRead(uid, giftId).catch(() => { opened.current = null; });
  };
  return <View key={missing ? 'unavailable' : giftId} onLayout={giftId ? openGift : undefined} style={styles.payment}>
    <SettingsGroup title={copy('gifts')} themeColors={colors}>
      {missing && <Text accessibilityLiveRegion="polite" style={[TYPE.caption, styles.giftHint, { color: colors.textColor2 }]}>
        {copy('gift_unavailable')}
      </Text>}
      {active && <SettingsRow themeColors={colors} showCaret={false}
        label={details?.title || copy('gift_active', {
          time: new Date(account.giftUntil).toLocaleString(getLocale(lang), { dateStyle: 'medium', timeStyle: 'short' }),
        })}
        desc={details ? [details.reason, details.deadline, copy('gift_overlap')].join('\n') : copy('gift_overlap')} />}
      {gifts.map(gift => {
        const { title, reason, deadline } = describeOrbitGift(gift, lang);
        const desc = gift.reason ? [reason, deadline].join('\n') : deadline;
        return <SettingsRow key={gift.id} themeColors={colors} label={title} desc={desc} showCaret={false} wrapRightContent
          rightContent={<AppButton label={copy('gift_activate')} accessibilityLabel={[copy('gift_activate'), title, desc].join(', ')}
            variant="tinted" themeColors={colors} disabled={!!busy || !canActivate}
            loading={busy === gift.id} onPress={() => onActivate(gift)} />} />;
      })}
      {gifts.length > 0 && waiting && <Text style={[TYPE.caption, styles.giftHint, { color: colors.textColor2 }]}>
        {copy(waiting)}
      </Text>}
    </SettingsGroup>
  </View>;
}

function Membership({ uid, giftId, colors, lang, onPrice, width, headerHeight, legal, scrollRef, reduceMotion }) {
  const { account, loading, failed, checkingAccess, isPremium, retry, refreshMembership,
    offlineUntil, offlineExpired, purchasePending, markPurchasePending } = useAccountAccess();
  const dialog = useAppDialog();
  const wide = width >= WIDE_LAYOUT;
  const palette = wide ? orbitColors : {
    ...colors, buttonColor: orbitColors.buttonColor, textOnButton: orbitColors.textOnButton,
  };
  const signIn = useGuestSignIn();
  const [refundOpen, setRefundOpen] = useState(false);
  const [offer, setOffer] = useState(null);
  const [priceError, setPriceError] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(null);
  const [restored, setRestored] = useState(null);
  const [reload, setReload] = useState(0);
  const [verification, setVerification] = useState(null);
  const processing = useRef(false);
  const [activating, setActivating] = useState(false);
  const copy = (key, values) => t(`premium.${key}`, lang, values);
  const now = Date.now();
  const restricted = account?.restrictedUntil > now;
  const simulated = account?.subscriptionStore === 'planit_dev';
  const subscriptionActive = account?.subscriptionUntil > now;
  const sandbox = premiumSandboxEnabled && !!uid && account?.premiumSandbox === true
    && !restricted && (!subscriptionActive || simulated);
  const pending = sandbox ? account.devPendingUntil > now : (purchasePending ?? error === 'pending');
  const realStore = !premiumSandboxEnabled && !account?.premiumSandbox && !simulated;
  const web = Platform.OS === 'web';
  const paddle = account?.subscriptionStore === 'paddle';
  const productId = web ? account?.webPriceId : account?.storeProducts?.[platformStore];
  const managementUrl = subscriptionManagementUrl(account);
  const managedHere = !!managementUrl || (web && paddle);
  const billing = subscriptionActive || account?.billingIssue || account?.autoResumeAt > now;
  const canManageMethods = realStore && web && account?.webBillingAvailable && (paddle || account.webBillingHistory);
  useEffect(() => {
    if (canManageMethods && takeRefundReturn()) setRefundOpen(true);
  }, [canManageMethods]);
  const portalOpened = useRef(false);
  const canUpdatePayment = canManageMethods && paddle && (subscriptionActive || account.billingIssue);
  const canSync = realStore && (account?.billingAvailable || account?.webBillingAvailable)
    && (account.billingLinked || billing);
  const verifying = canSync && verification !== 'ready';
  const verifiedBilling = canManageMethods && !loading && !failed && !checkingAccess && !verifying
    && !pending && !account.billingIssue && !(account.autoResumeAt > now);
  const renewalOff = verifiedBilling && paddle && subscriptionActive && account.renewing === false;
  // A trial or a separate grant can keep Orbit available after the paid term ends.
  const termEnded = verifiedBilling && account.webBillingHistory && !billing && !account.subscriptionStore;
  const available = realStore && (web ? account?.webBillingAvailable === true
    : account?.billingAvailable === true && productId !== undefined && store.storeAvailable);
  const paid = (realStore || simulated) && subscriptionActive;
  const upgrade = web && account?.webTrialUpgrade && account.trialUntil > now;
  const giftActive = account?.giftUntil > now;
  const giftOffer = giftActive && account.giftOnly === true;
  const waiting = giftActive ? 'gift_wait' : restricted ? 'gift_restricted' : pending ? 'gift_pending' : null;
  const canActivate = !!uid && !giftActive && !restricted && !pending && !checkingAccess && !loading && !failed;
  const ready = !checkingAccess && !restricted && !billing && !pending && !verifying;
  const canStart = ready && !isPremium;
  const showOffer = available && !!productId && store.storeAvailable && ready && (!isPremium || upgrade || giftOffer);
  const loadingPrice = showOffer && !offer && !priceError;
  const trial = account?.trialAvailable && canStart;
  const testApple = Platform.OS === 'ios' && uid && account && !failed && !loading && realStore
    && canStart && productId === undefined && !!store.appleTest;
  const canRestore = available && (web ? !billing || paddle : !billing && !pending) && !verifying;
  const expires = account?.premiumUntil;
  const savedDays = paid && isPremium ? account.savedOrbitDays : 0;
  const lifetimePaid = paid && !simulated && expires === 'lifetime';
  const showRenewalWarning = (savedDays > 0 || lifetimePaid) && !simulated && account.renewing === true
    && !account.billingIssue && !(account.autoResumeAt > now) && !verifying && !checkingAccess && !failed;
  const subscriptionStatus = simulated ? (account.renewing ? 'dev_renewing' : 'dev_until')
    : (account?.renewing ? 'renews' : 'subscription_until');
  const subscriptionProvidesAccess = paid && account.subscriptionUntil === expires;
  const trialProvidesAccess = account?.trialUntil > now && account.trialUntil === expires;
  const status = subscriptionProvidesAccess ? subscriptionStatus : lifetimePaid ? 'lifetime_paid'
    : expires === 'lifetime' ? 'lifetime' : trialProvidesAccess ? 'trial_until' : 'until';
  const daysLeft = trialProvidesAccess ? Math.ceil((expires - now) / 86400000) : 0;
  const date = value => new Date(value).toLocaleDateString(getLocale(lang),
    { year: 'numeric', month: 'long', day: 'numeric' });
  const trialSummary = web && isPremium && !activating && status === 'trial_until'
    ? copy('web_trial', { date: date(expires), count: daysLeft }) : null;

  useLayoutEffect(() => {
    if (giftActive && error === 'gift_error') setError(null);
  }, [giftActive, error]);

  useEffect(() => {
    onPrice(null);
    setOffer(null);
    setPriceError(null);
    if (!showOffer) return;
    let active = true;
    store.monthlyOffer(uid).then(value => {
      if (active) {
        setOffer(value);
        onPrice(value.price);
      }
    }).catch(() => {
      if (active) setPriceError(web ? 'web_price_error' : 'store_error');
    });
    return () => { active = false; };
  }, [uid, showOffer, web, productId, reload, onPrice]);

  useEffect(() => {
    if (!uid || !canSync) {
      setVerification(null);
      return;
    }
    let active = true;
    let sequence = 0;
    const refresh = async () => {
      const attempt = ++sequence;
      setVerification('checking');
      try {
        const result = await requestPremiumAccess(uid, 'sync');
        if (!active || attempt !== sequence) return;
        if (typeof result?.active !== 'boolean') throw new Error('billing_invalid');
        if (result.active && !subscriptionActive) refreshMembership();
        else retry();
        setVerification('ready');
      } catch {
        if (active && attempt === sequence) setVerification('failed');
      }
    };
    refresh();
    if (!web) {
      const subscription = AppState.addEventListener('change', state => {
        if (state === 'active') refresh();
      });
      return () => { active = false; subscription.remove(); };
    }
    const browser = window;
    const onFocus = () => {
      if (!portalOpened.current) return;
      portalOpened.current = false;
      refresh();
    };
    browser.addEventListener('pageshow', refresh);
    browser.addEventListener('focus', onFocus);
    return () => {
      active = false;
      browser.removeEventListener('pageshow', refresh);
      browser.removeEventListener('focus', onFocus);
    };
  }, [uid, web, canSync, subscriptionActive, retry, refreshMembership, reload]);

  const act = async (action, gift) => {
    const payment = action === 'updatePaymentWeb' || action === 'methodsWeb';
    if (processing.current || checkingAccess || (action === 'manage' && !managedHere)
      || (action === 'updatePaymentWeb' && !canUpdatePayment) || (payment && !canManageMethods)
      || (action === 'restore' && !canRestore) || (action === 'buy' && (!showOffer || !offer))
      || (action === 'trial' && !trial) || (gift && (!canActivate || gift.claimUntil <= Date.now()))) return;
    processing.current = true;
    setBusy(gift?.id ?? action);
    try {
      if (gift) {
        const confirmed = await dialog.confirm({
          title: copy('gift_confirm', { count: gift.days }),
          message: copy('gift_terms'),
          confirmLabel: copy('gift_activate'),
        });
        if (!confirmed) return;
      }
      setError(null);
      setRestored(null);
      if (gift) {
        const result = await requestPremiumAccess(uid, 'activateOrbitGift', gift.id);
        if (!Number.isSafeInteger(result?.giftUntil)) throw new Error('gift_unconfirmed');
        refreshMembership();
      } else if (payment || (action === 'manage' && paddle)) {
        await manageWebSubscription(uid, payment ? action : 'manageWeb');
        portalOpened.current = true;
      } else if (action === 'manage') {
        await Linking.openURL(managementUrl);
      } else if (action === 'trial' || sandbox) {
        const result = await requestPremiumAccess(uid, action);
        setActivating(action === 'trial' || action === 'devBuy' || (action === 'devRestore' && result.active));
        if (action === 'devRestore') setRestored(result.active === true);
        refreshMembership(result.ok === true && ['devExpire', 'devReset', 'devRefund'].includes(action));
      } else {
        const result = await store.completePurchase(uid, action === 'buy' ? offer : null, lang);
        setActivating(!paid && (result === 'active' || (result === 'pending' && !isPremium)));
        if (result === 'active') {
          if (!paid) markPurchasePending?.();
          refreshMembership();
        } else if (result === 'cancelled') {
          retry();
        } else {
          if (result === 'pending') markPurchasePending?.();
          retry();
          if (result !== 'checkout_open' && !(result === 'pending' && purchasePending !== undefined)
            && !(web && (pending || billing) && result === 'not_found')) {
            setError(web && result === 'not_found' ? 'web_missing' : result);
          }
        }
      }
    } catch (failure) {
      if (gift) setError(failure.message === 'gift_unavailable' ? 'gift_unavailable' : 'gift_error');
      else if (failure.message === 'offer_changed') {
        setError('offer_changed');
        setReload(value => value + 1);
      } else if (failure.message === 'portal_blocked') setError('portal_blocked');
      else if (action === 'trial') setError('trial_error');
      else if (sandbox) setError('dev_error');
      else if (payment || (action === 'manage' && paddle)) setError('portal_error');
      else setError(web ? 'web_error' : 'store_error');
      refreshMembership();
    } finally {
      processing.current = false;
      setBusy(null);
    }
  };
  const button = (action, label, variant = 'primary', buttonColors = palette) => <AppButton label={label}
    themeColors={buttonColors}
    size={variant === 'primary' ? 'lg' : 'md'} icon={variant === 'primary' ? ArrowRight : undefined} iconPosition="end"
    fullWidth variant={variant} disabled={!!busy || checkingAccess || (action === 'buy' && (pending || !offer))}
    loading={busy === action || (action === 'buy' && loadingPrice)} onPress={() => act(action)} />;
  const hint = [TYPE.caption, !wide && styles.center, { color: palette.textColor2 }];
  const paymentRow = (action, icon, label, desc) => <SettingsRow themeColors={colors} icon={icon}
    label={copy(label)} desc={copy(desc)} accessibilityHint={copy(desc)} disabled={!!busy || checkingAccess}
    loading={busy === action} onPress={() => act(action)} />;
  const manageLabel = paddle ? (account.renewing ? 'web_cancel' : 'web_manage')
    : account?.subscriptionStore === 'app_store' ? 'manage_apple' : 'manage_google';
  const pendingLabel = account?.webCheckoutUntil > now && error !== 'pending'
    ? 'checkout_open' : web ? 'web_pending' : 'pending';
  const elsewhere = paddle ? 'web_elsewhere' : account?.subscriptionStore === 'app_store'
    ? 'apple_elsewhere' : account?.subscriptionStore === 'play_store' ? 'google_elsewhere' : 'other_store';
  return <>
    <OrbitHero lang={lang} wide={wide} headerHeight={headerHeight} scrollRef={scrollRef} reduceMotion={reduceMotion}>
      <Text accessibilityRole="header" style={[styles.headline, { color: palette.textColor }, width >= 840 && styles.largeHeadline,
        !wide && styles.center, isPremium && styles.status, trialSummary && styles.trialSummary]}>
        {trialSummary ?? copy(isPremium ? activating ? 'activated' : 'active' : account?.premiumEnded ? 'ended' : 'headline')}
      </Text>
      {!isPremium && !account?.premiumEnded && <Text style={[styles.pitch, { color: palette.textColor2 }, !wide && styles.center]}>
        {copy('pitch')}
      </Text>}
      {savedDays > 0 && <View accessibilityLiveRegion="polite" style={styles.noticeText}>
        <Text style={[TYPE.subtitle, !wide && styles.center, { color: palette.textColor }]}>
          {copy('saved_days', { count: savedDays })}
        </Text>
        <Text style={hint}>{copy('saved_days_start')}</Text>
      </View>}
      {isPremium && !trialSummary && !savedDays && (expires === 'lifetime' || expires > now) && <Text style={hint}>{copy(status, {
        date: typeof expires === 'number' ? date(expires) : '',
      })}</Text>}
      {isPremium && activating && <Text accessibilityLiveRegion="polite" style={hint}>{copy('activated_info')}</Text>}
      {!isPremium && account?.premiumEnded && <Text style={hint}>{copy('ended_info')}</Text>}
      {trialProvidesAccess && !trialSummary && <Text style={hint}>{copy('days_left', { count: daysLeft })}</Text>}
      {trialProvidesAccess && !web && !billing && !pending && !verifying && <Text style={hint}>
        {copy('trial_ends_automatically')}
      </Text>}
      {paid && !simulated && !paddle && !verifying && !failed && account.renewing === false
        && !account.billingIssue && !(account.autoResumeAt > now) &&
        <Text style={hint}>{copy('store_renewal_off')}</Text>}
      {account?.autoResumeAt > now && <Text style={hint}>
        {copy('auto_resume', { date: date(account.autoResumeAt) })}
      </Text>}
      {account?.billingIssue && <Text accessibilityRole="alert" style={[hint, { color: palette.dangerColor }]}>
        {account.graceUntil > now ? copy(simulated ? 'dev_grace_until' : 'grace', { date: date(account.graceUntil) })
          : copy(simulated ? 'dev_payment_issue' : paddle ? 'web_payment_issue' : 'payment_issue')}
      </Text>}
      {pending && !paid && <Text accessibilityLiveRegion="polite" style={hint}>
        {copy(pendingLabel)}
      </Text>}
      {canStart && !busy && !failed && !error && account?.checkoutOutcome === 'sandbox' &&
        <Text accessibilityLiveRegion="polite" style={hint}>{copy('test_purchase')}</Text>}
      {paid && !subscriptionProvidesAccess && <Text style={hint}>
        {copy(subscriptionStatus, { date: date(account.subscriptionUntil) })}
      </Text>}
      {showRenewalWarning && <Text accessibilityLiveRegion="polite" style={hint}>{copy('grant_renewal')}</Text>}
      {(!uid || trial) && <Text style={hint}>{copy('trial_account')}</Text>}
      {!uid && <AppButton fullWidth size="lg" icon={ArrowRight} iconPosition="end" label={copy('sign_in')} themeColors={palette}
        onPress={() => signIn()} />}
      {loading && <View style={styles.loading}><MorphingLoader size={26} color={palette.textColor2} /></View>}
      {verifying && verification === 'failed' && <>
        <Text accessibilityRole="alert" style={hint}>{copy('access_error')}</Text>
        <AppButton fullWidth themeColors={palette} variant="tinted" label={t('common.retry', lang)}
          onPress={() => setReload(value => value + 1)} />
      </>}
      {(checkingAccess || (verifying && verification !== 'failed' && !billing)) && <Text accessibilityLiveRegion="polite" style={hint}>{copy('checking_access')}</Text>}
      {failed && <>
        <Text style={hint} accessibilityLiveRegion="polite">{offlineUntil
          ? copy('offline_until', { time: new Date(offlineUntil).toLocaleString(getLocale(lang), {
            dateStyle: 'medium', timeStyle: 'short',
          }) }) : copy(offlineExpired ? 'offline_expired' : 'access_error')}</Text>
        <AppButton fullWidth themeColors={palette} variant="tinted" onPress={retry} label={t('common.retry', lang)} />
      </>}
      {trial && <>
        {button('trial', copy('try'))}
        <Text style={hint}>{copy('no_card')}</Text>
      </>}
      {showOffer && (offer || (web && loadingPrice)) && <>
        {upgrade && <Text style={hint}>{copy('web_upgrade')}</Text>}
        {giftActive && <Text style={hint}>{copy('gift_purchase')}</Text>}
        {button('buy', offer ? copy('buy', { price: offer.price }) : copy('web_price_loading'), trial ? 'tinted' : 'primary')}
        <Text style={hint}>{copy(web ? 'web_renewal' : Platform.OS === 'ios' ? 'apple_renewal' : 'google_renewal')}</Text>
        <View style={[styles.legalLinks, !wide && styles.centerLinks]}>
          {Object.entries(legalLabels).map(([type, label]) => <Pressable key={type} accessibilityRole="link" onPress={() => legal(type)}
            style={styles.legalLink}>
            <Text style={[TYPE.caption, styles.underline, { color: palette.accentTextColor }]}>
              {t(label, lang)}
            </Text>
          </Pressable>)}
        </View>
      </>}
      {!web && loadingPrice && <MorphingLoader size={26} color={palette.textColor2} />}
      {testApple && <AppleTestPurchase key={uid} uid={uid} copy={copy} hint={hint} lang={lang} palette={palette} />}
      {account && !sandbox && canStart && !trial && !showOffer && !testApple && <Text style={hint}>
        {copy(Platform.OS === 'android' && productId === null && canRestore ? 'google_sales_paused'
          : !web && account.webBillingAvailable && !account.billingAvailable ? 'mobile_purchase_unavailable' : 'unavailable')}
      </Text>}
      {realStore && billing && (managedHere
        ? button('manage', copy(manageLabel), 'tinted')
        : <Text style={hint}>{copy(elsewhere)}</Text>)}
      {canRestore && button('restore', copy(web ? 'web_check' : 'restore'), 'ghost')}
      {error && error !== 'pending' && <Text accessibilityLiveRegion="polite"
        style={[hint, error.endsWith('_error') && { color: palette.dangerColor }]}>{copy(error)}</Text>}
      {showOffer && !offer && priceError && <>
        {priceError !== error && <Text accessibilityLiveRegion="polite" style={[hint, { color: palette.dangerColor }]}>
          {copy(priceError)}
        </Text>}
        <AppButton themeColors={palette} label={t('common.retry', lang)} variant="tinted"
          disabled={!!busy} onPress={() => setReload(value => value + 1)} />
      </>}
    </OrbitHero>
    <OrbitGifts uid={uid} account={account} giftId={giftId} colors={colors} lang={lang} busy={busy} canActivate={canActivate}
      waiting={waiting} onActivate={gift => act('activateOrbitGift', gift)}
      headerHeight={headerHeight} scrollRef={scrollRef} reduceMotion={reduceMotion} />
    {canManageMethods && <View style={styles.payment}>
      <SettingsGroup title={copy('web_billing')} themeColors={colors}>
        {(renewalOff || termEnded) && <View style={styles.billingNotice}>
          <View accessibilityLiveRegion="polite" style={styles.noticeText}>
            <Text accessibilityRole="header" style={[TYPE.subtitle, { color: colors.textColor }]}>
              {copy(renewalOff ? 'web_renewal_off' : 'web_term_ended')}
            </Text>
            {termEnded && isPremium && <Text style={[TYPE.body, { color: colors.textColor }]}>
              {trialProvidesAccess ? copy('web_trial_remains', { date: date(expires) }) : copy('web_access_remains')}
            </Text>}
            <Text style={[TYPE.body, { color: colors.textColor2 }]}>
              {renewalOff ? copy('web_renewal_off_info', { date: date(account.subscriptionUntil) }) : copy('web_term_ended_info')}
            </Text>
          </View>
          <AppButton label={copy('web_manage_methods')} accessibilityHint={copy('web_methods_portal')}
            themeColors={colors} variant="tinted" icon={Wallet} fullWidth={!wide}
            disabled={!!busy || checkingAccess} loading={busy === 'methodsWeb'} onPress={() => act('methodsWeb')} />
        </View>}
        {canUpdatePayment && paymentRow('updatePaymentWeb', CreditCard, 'web_update_method',
          account.billingIssue ? 'web_overdue' : 'web_update_hint')}
        {!renewalOff && !termEnded && paymentRow('methodsWeb', Wallet, 'web_methods',
          billing && paddle ? 'web_methods_hint' : 'web_history_hint')}
        <SettingsRow icon={Receipt} themeColors={colors} label={copy('web_refund')} desc={copy('web_refund_hint')}
          accessibilityHint={copy('web_refund_hint')} disabled={!!busy || checkingAccess}
          onPress={() => setRefundOpen(true)} />
      </SettingsGroup>
      {refundOpen && <OrbitRefundSheet uid={uid} lang={lang} colors={colors}
        onClose={() => setRefundOpen(false)} />}
    </View>}
    {sandbox && <TestSubscription account={account} monthly={simulated && paid} busy={!!busy || checkingAccess}
      button={(action, label, variant) => button(action, label, variant, colors)}
      colors={colors} lang={lang} restored={restored} reduceMotion={reduceMotion} />}
  </>;
}

export default function PremiumScreen({ navigation, route }) {
  const scrollRef = useAnimatedRef();
  const contentRef = useRef(null);
  const reduceMotion = useReducedMotionPreference();
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    // Web onLayout fires after paint. Measure the settings pane before showing the first frame.
    if (Platform.OS === 'web' && contentRef.current?.offsetWidth) setWidth(contentRef.current.offsetWidth);
  }, []);
  const wide = width >= WIDE_LAYOUT;
  const { embedded } = useSettingsPresentation();
  const insets = useSafeAreaInsets();
  const headerHeight = !embedded && !wide ? getSettingsHeaderHeight(insets.top) : 0;
  const [price, setPrice] = useState(null);
  const [premiumPercent, setPremiumPercent] = useState();
  const { user, lang, global, schedule } = useScheduleData();
  const { colors } = useAppTheme();
  const { isPremium, quotaRevision, account } = useAccountAccess();
  const requestedGift = route?.params?.giftId;
  const giftId = user?.uid && validOrbitGiftId(requestedGift) && (Platform.OS !== 'ios'
    || (account?.activeOrbitGift?.id === requestedGift && account.giftUntil > Date.now())) ? requestedGift : undefined;
  const copy = key => t(`premium.${key}`, lang);
  const dialog = useAppDialog();
  const legal = documentType => {
    if (documentType !== 'provider') return navigation.navigate('LegalDocument', { documentType });
    return Linking.openURL(getLegalDocumentBrowserUrl(documentType, lang)).catch(() => {
      dialog.alert({ title: t('common.error', lang), message: t('settings.about_screen.link_open_failed', lang) });
    });
  };
  const comparison = <PlanComparison lang={lang} colors={colors} price={price} premiumPercent={user?.uid ? premiumPercent : null} />;
  const coverHeader = headerHeight ? { title: <OrbitLogo lang={lang} />, backgroundColor: '#211D3C' } : undefined;
  return <SettingsScreenLayout title={copy('subscription')} scrollRef={scrollRef} wideContent
    coverHeader={coverHeader} headerInset={wide ? Math.round(width * ORBIT_BANNER_INSET) : undefined} contentContainerStyle={styles.content}>
    <View ref={contentRef} onLayout={({ nativeEvent }) => {
      const measured = Math.floor(nativeEvent.layout.width);
      if (measured > 0) setWidth(measured);
    }}>
      <Membership key={user?.uid || 'guest'} uid={user?.uid} giftId={giftId} lang={lang} colors={colors} onPrice={setPrice}
        width={width} headerHeight={headerHeight} legal={legal} scrollRef={scrollRef} reduceMotion={reduceMotion} />
      {!isPremium && <View style={styles.demo}><PremiumDemo lang={lang} colors={colors} /></View>}
      {!isPremium && comparison}
      <OrbitBenefits navigation={navigation} lang={lang} colors={colors} width={width}
        isPremium={isPremium} reduceMotion={reduceMotion} />
      <View style={wide && styles.columns}>
        <View style={wide && styles.column}>
          <SettingsGroup title={copy('study_tools')} themeColors={colors}>
            <SettingsRow icon={CheckSquare} label={copy('compare_advanced')} desc={copy('advanced_hint')}
              themeColors={colors} onPress={() => navigation.getParent().navigate('TasksTab')} />
            <SettingsRow icon={ListChecks} label={t('study.bulk', lang)} themeColors={colors}
              desc={copy('bulk_hint')} value={!isPremium ? copy('compare_paid') : undefined}
              onPress={isPremium ? () => navigation.getParent().navigate('TasksTab', { study: 'bulk' }) : undefined} />
          </SettingsGroup>
        </View>
        <View style={wide && styles.column}>
          <SettingsGroup title={copy('extras')} themeColors={colors}>
            <SettingsRow icon={SquaresFour} label={copy(Platform.OS === 'web' ? 'card_styles' : 'card_widget_styles')}
              themeColors={colors} onPress={() => navigation.navigate('Theme', { panel: 'cards' })} />
            <SettingsRow icon={Shapes} label={copy('extra_icons')} desc={copy('icons_hint')} themeColors={colors}
              onPress={schedule?.id ? () => navigation.navigate('ScheduleEditorScreen', { scheduleId: schedule.id }) : undefined} />
            {Platform.OS !== 'web' && <SettingsRow icon={Prohibit} label={copy('ads')} themeColors={colors} />}
          </SettingsGroup>
        </View>
      </View>
      {user?.uid && <PremiumUsage key={user.uid + String(isPremium)} uid={user.uid} library={global?.fileLibrary}
        isPremium={isPremium} quotaRevision={quotaRevision} colors={colors} lang={lang} onPremiumPercent={setPremiumPercent} />}
      {isPremium && <View style={styles.memberComparison}>{comparison}</View>}
      <PremiumDetails lang={lang} colors={colors} />
      {(!user?.uid || price) && <AppButton label={copy('back_to_offer')}
        icon={ArrowUp} iconPosition="end" fullWidth size="lg" themeColors={colors} color="#3F50D9"
        style={styles.backToOffer} onPress={() => scrollRef.current?.scrollTo({ y: 0, animated: !reduceMotion })} />}
      {!price && <SettingsGroup themeColors={colors}>
        <SettingsRow themeColors={colors} label={t(legalLabels.terms, lang)}
          icon={FileText} onPress={() => legal('terms')} />
        <SettingsRow themeColors={colors} label={t(legalLabels.privacy, lang)}
          icon={ShieldCheck} onPress={() => legal('privacy')} />
        <SettingsRow themeColors={colors} label={t(legalLabels.provider, lang)}
          icon={IdentificationCard} accessibilityRole="link" onPress={() => legal('provider')} />
      </SettingsGroup>}
      <View style={styles.footerArt} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <SleepingPlum />
      </View>
    </View>
  </SettingsScreenLayout>;
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: SPACE.lg },
  headline: { fontWeight: '800', fontSize: 25, lineHeight: 30, letterSpacing: -0.7 },
  largeHeadline: { fontSize: 32, lineHeight: 38, letterSpacing: -1 },
  pitch: { fontSize: 16, lineHeight: 22, marginBottom: SPACE.md },
  status: { ...TYPE.subtitle, color: '#B3FCE6', letterSpacing: 0, borderRadius: RADIUS.pill,
    paddingHorizontal: SPACE.md, paddingVertical: SPACE.xs, backgroundColor: '#1D383E' },
  trialSummary: { ...TYPE.label, maxWidth: '100%', textAlign: 'center' },
  sandbox: { marginTop: SPACE.lg, borderWidth: StyleSheet.hairlineWidth, borderRadius: RADIUS.surface, overflow: 'hidden' },
  testActions: { gap: SPACE.sm, padding: SPACE.md },
  center: { textAlign: 'center' },
  // As tall as the trial button with its hint, so the page below stays put when they replace the loader.
  loading: { minHeight: CONTROL_HEIGHT.lg + SPACE.sm + TYPE.caption.lineHeight, justifyContent: 'center' },
  demo: { marginTop: SPACE.xl },
  payment: { marginTop: SPACE.xl },
  giftHint: { padding: SPACE.md },
  memberComparison: { marginBottom: SPACE.xl },
  billingNotice: { padding: SPACE.lg, gap: SPACE.md },
  noticeText: { gap: SPACE.xs },
  legalLinks: { flexDirection: 'row', flexWrap: 'wrap', columnGap: SPACE.md },
  centerLinks: { justifyContent: 'center' },
  legalLink: { minHeight: Platform.OS === 'ios' ? 44 : 36, justifyContent: 'center' },
  underline: { textDecorationLine: 'underline' },
  backToOffer: { maxWidth: 420, width: '100%', alignSelf: 'center', marginBottom: SPACE.xl },
  footerArt: { width: '100%', maxWidth: 264, aspectRatio: 2, alignSelf: 'center' },
  columns: { flexDirection: 'row', gap: SPACE.lg },
  column: { flex: 1 },
});
