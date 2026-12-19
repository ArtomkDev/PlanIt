import React, { useEffect, useRef, useState } from 'react';
import { AppState, Linking, Platform, StyleSheet, Text, View } from 'react-native';
import { AppWindow, ArrowRight, ArrowUp, ChartBar, CheckSquare, Cloud, FileText, ListChecks, Prohibit, Shapes, ShieldCheck, SquaresFour } from 'phosphor-react-native';
import AppButton from '../../../../components/ui/AppButton';
import MorphingLoader from '../../../../components/ui/MorphingLoader';
import SettingsGroup from '../../../../components/ui/SettingsKit/SettingsGroup';
import SettingsRow from '../../../../components/ui/SettingsKit/SettingsRow';
import { RADIUS, SPACE, TYPE } from '../../../../config/uiTokens';
import { useScheduleData } from '../../../../context/ScheduleProvider';
import useAppTheme from '../../../../hooks/useAppTheme';
import useGuestSignIn from '../../../../hooks/useGuestSignIn';
import useReducedMotionPreference from '../../../../hooks/useReducedMotionPreference';
import SettingsScreenLayout from '../../../../layouts/SettingsScreenLayout';
import { manageWebSubscription, platformStore, premiumSandboxEnabled, requestPremiumAccess, subscriptionManagementUrl } from '../../../../services/accountAccessService';
import * as store from '../../../../services/premiumStore';
import { getLocale, t } from '../../../../utils/i18n';
import { useAccountAccess } from '../../AccountAccessContext';
import { supportsAppIcons } from '../../../../services/appIconService';
import { SleepingPlum } from './OrbitIllustrations';
import { OrbitBenefits, OrbitHero, orbitColors } from './OrbitShowcase';
import { AiLimits, PremiumDemo, PremiumDetails, PremiumUsage } from './PremiumDetails';

const WIDE_LAYOUT = 660;

function TestSubscription({ account, monthly, button, colors, lang, restored }) {
  const [expanded, setExpanded] = useState(false);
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
      {!manual && (monthly ? button('devRenew', copy('dev_renew'), 'tinted')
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

function AppleTestPurchase({ uid, copy, hint, lang }) {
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
    {status === 'loading' && <MorphingLoader size={26} />}
    {['ready', 'cancelled', 'processing'].includes(status) && <AppButton themeColors={orbitColors} fullWidth
      label={copy('apple_test_buy', { price })} loading={status === 'processing'} disabled={status === 'processing'}
      onPress={purchase} />}
    {(status === 'verified' || canRetry) &&
      <Text accessibilityLiveRegion="polite" style={hint}>{copy('apple_test_' + status)}</Text>}
    {canRetry && <AppButton themeColors={orbitColors} fullWidth
      variant="tinted" label={t('common.retry', lang)} onPress={() => {
        setStatus('loading');
        setAttempt(value => value + 1);
      }} />}
  </>;
}

function Membership({ uid, colors, lang, onPrice, width }) {
  const { account, loading, failed, checkingAccess, isPremium, retry, refreshMembership,
    offlineUntil, offlineExpired, purchasePending, markPurchasePending } = useAccountAccess();
  const wide = width >= WIDE_LAYOUT;
  const signIn = useGuestSignIn();
  const [offer, setOffer] = useState(null);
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
  const canSync = realStore && (account?.billingAvailable || account?.webBillingAvailable)
    && (account.billingLinked || billing);
  const verifying = canSync && verification !== 'ready';
  const available = realStore && (web ? account?.webBillingAvailable === true
    : account?.billingAvailable === true && productId !== undefined && store.storeAvailable);
  const paid = (realStore || simulated) && subscriptionActive;
  const canStart = !checkingAccess && !restricted && !isPremium && !billing && !pending && !verifying;
  const showOffer = available && !!productId && store.storeAvailable && canStart;
  const trial = account?.trialAvailable && canStart;
  const testApple = Platform.OS === 'ios' && uid && account && !failed && !loading && realStore
    && canStart && !account.billingAvailable && !!store.appleTest;
  const canRestore = available && (web ? !billing || paddle : !billing && !pending) && !verifying;
  const expires = account?.premiumUntil;
  const subscriptionStatus = simulated ? (account.renewing ? 'dev_renewing' : 'dev_until')
    : (account?.renewing ? 'renews' : 'subscription_until');
  const subscriptionProvidesAccess = paid && account.subscriptionUntil === expires;
  const status = subscriptionProvidesAccess ? subscriptionStatus
    : expires === 'lifetime' ? 'lifetime' : account?.trialUntil === expires ? 'trial_until' : 'until';
  const date = value => new Date(value).toLocaleDateString(getLocale(lang),
    { year: 'numeric', month: 'long', day: 'numeric' });

  useEffect(() => {
    onPrice(null);
    setOffer(null);
    if (!showOffer) return;
    let active = true;
    store.monthlyOffer(uid).then(value => {
      if (active) {
        setOffer(value);
        onPrice(value.price);
      }
    }).catch(() => {
      if (active) setError(web ? 'web_error' : 'store_error');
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
    browser.addEventListener('pageshow', refresh);
    return () => { active = false; browser.removeEventListener('pageshow', refresh); };
  }, [uid, web, canSync, subscriptionActive, retry, refreshMembership, reload]);

  const act = async action => {
    if (processing.current || checkingAccess || (action === 'manage' && !managedHere)
      || (action === 'restore' && !canRestore) || (action === 'buy' && (!showOffer || !offer))
      || (action === 'trial' && !trial)) return;
    processing.current = true;
    setBusy(action);
    setError(null);
    setRestored(null);
    try {
      if (action === 'manage') {
        if (paddle) await manageWebSubscription(uid);
        else await Linking.openURL(managementUrl);
      } else if (action === 'trial' || sandbox) {
        const result = await requestPremiumAccess(uid, action);
        setActivating(action === 'trial' || action === 'devBuy' || (action === 'devRestore' && result.active));
        if (action === 'devRestore') setRestored(result.active === true);
        refreshMembership(result.ok === true && ['devExpire', 'devReset', 'devRefund'].includes(action));
      } else {
        const result = await store.completePurchase(uid, action === 'buy' ? offer : null, lang);
        setActivating(!paid && (result === 'active' || result === 'pending'));
        if (result === 'active') {
          if (!paid) markPurchasePending?.();
          refreshMembership();
        } else if (result === 'cancelled') {
          retry();
        } else {
          if (result === 'pending') markPurchasePending?.();
          retry();
          if (result !== 'checkout_open' && !(web && pending && result === 'not_found')) {
            setError(web && result === 'not_found' ? 'web_missing' : result);
          }
        }
      }
    } catch (failure) {
      if (failure.message === 'offer_changed') {
        setError('offer_changed');
        setReload(value => value + 1);
      } else if (action === 'trial') setError('trial_error');
      else if (sandbox) setError('dev_error');
      else if (action === 'manage' && paddle) setError('portal_error');
      else setError(web ? 'web_error' : 'store_error');
      refreshMembership();
    } finally {
      processing.current = false;
      setBusy(null);
    }
  };
  const button = (action, label, variant = 'primary', palette = orbitColors) => <AppButton label={label}
    themeColors={palette}
    size={variant === 'primary' ? 'lg' : 'md'} icon={variant === 'primary' ? ArrowRight : undefined} iconPosition="end"
    fullWidth variant={variant} disabled={!!busy || checkingAccess || (pending && action === 'buy')}
    loading={busy === action} onPress={() => act(action)} />;
  const hint = [TYPE.caption, !wide && styles.center, { color: orbitColors.textColor2 }];
  const manageLabel = paddle ? (account.renewing ? 'web_cancel' : 'web_manage')
    : account?.subscriptionStore === 'app_store' ? 'manage_apple' : 'manage_google';
  const pendingLabel = account?.webCheckoutUntil > now ? 'checkout_open' : web ? 'web_pending' : 'pending';
  const elsewhere = paddle ? 'web_elsewhere' : account?.subscriptionStore === 'app_store'
    ? 'apple_elsewhere' : account?.subscriptionStore === 'play_store' ? 'google_elsewhere' : 'other_store';
  return <>
    <OrbitHero lang={lang} wide={wide}>
      <Text style={[styles.headline, width >= 840 && styles.largeHeadline, !wide && styles.center, isPremium && styles.status]}>
        {copy(isPremium ? activating ? 'activated' : 'active' : account?.premiumEnded ? 'ended' : 'headline')}
      </Text>
      {!isPremium && !account?.premiumEnded && <Text style={[styles.pitch, !wide && styles.center]}>
        {copy('pitch')}
      </Text>}
      {isPremium && (expires === 'lifetime' || expires > now) && <Text style={hint}>{copy(status, {
        date: typeof expires === 'number' ? date(expires) : '',
      })}</Text>}
      {isPremium && activating && <Text accessibilityLiveRegion="polite" style={hint}>{copy('activated_info')}</Text>}
      {!isPremium && account?.premiumEnded && <Text style={hint}>{copy('ended_info')}</Text>}
      {account?.trialUntil > now && account.trialUntil === expires && <Text style={hint}>
        {copy('days_left', { count: Math.ceil((expires - now) / 86400000) })}
      </Text>}
      {account?.autoResumeAt > now && <Text style={hint}>
        {copy('auto_resume', { date: date(account.autoResumeAt) })}
      </Text>}
      {account?.billingIssue && <Text accessibilityRole="alert" style={[hint, { color: orbitColors.dangerColor }]}>
        {account.graceUntil > now ? copy(simulated ? 'dev_grace_until' : 'grace', { date: date(account.graceUntil) })
          : copy(simulated ? 'dev_payment_issue' : paddle ? 'web_payment_issue' : 'payment_issue')}
      </Text>}
      {pending && !paid && <Text accessibilityLiveRegion="polite" style={hint}>
        {copy(pendingLabel)}
      </Text>}
      {paid && !subscriptionProvidesAccess && <Text style={hint}>
        {copy(subscriptionStatus, { date: date(account.subscriptionUntil) })}
      </Text>}
      {!uid && <AppButton fullWidth size="lg" icon={ArrowRight} iconPosition="end" label={copy('sign_in')} themeColors={orbitColors}
        onPress={() => signIn()} />}
      {loading && <MorphingLoader size={26} />}
      {verifying && verification === 'failed' && <>
        <Text accessibilityRole="alert" style={hint}>{copy('access_error')}</Text>
        <AppButton fullWidth themeColors={orbitColors} variant="tinted" label={t('common.retry', lang)}
          onPress={() => setReload(value => value + 1)} />
      </>}
      {(checkingAccess || (verifying && verification !== 'failed' && !billing)) && <Text accessibilityLiveRegion="polite" style={hint}>{copy('checking_access')}</Text>}
      {failed && <>
        <Text style={hint} accessibilityLiveRegion="polite">{offlineUntil
          ? copy('offline_until', { time: new Date(offlineUntil).toLocaleString(getLocale(lang), {
            dateStyle: 'medium', timeStyle: 'short',
          }) }) : copy(offlineExpired ? 'offline_expired' : 'access_error')}</Text>
        <AppButton fullWidth themeColors={orbitColors} variant="tinted" onPress={retry} label={t('common.retry', lang)} />
      </>}
      {trial && <>
        {button('trial', copy('try'))}
        <Text style={hint}>{copy('no_card')}</Text>
      </>}
      {showOffer && offer && <>
        {button('buy', copy('buy', { price: offer.price }), trial ? 'tinted' : 'primary')}
        <Text style={hint}>{copy(web ? 'web_renewal' : Platform.OS === 'ios' ? 'apple_renewal' : 'google_renewal')}</Text>
      </>}
      {showOffer && !offer && !error && <MorphingLoader size={26} />}
      {testApple && <AppleTestPurchase key={uid} uid={uid} copy={copy} hint={hint} lang={lang} />}
      {account && !sandbox && canStart && !trial && !showOffer && !testApple && <Text style={hint}>
        {copy(realStore && web && account.billingAvailable && !account.webBillingAvailable ? 'web' : 'unavailable')}
      </Text>}
      {realStore && billing && (managedHere
        ? button('manage', copy(manageLabel), 'tinted')
        : <Text style={hint}>{copy(elsewhere)}</Text>)}
      {canRestore && button('restore', copy(web ? 'web_check' : 'restore'), 'ghost')}
      {error && error !== 'pending' && <Text accessibilityLiveRegion="polite"
        style={[hint, error.endsWith('_error') && { color: orbitColors.dangerColor }]}>{copy(error)}</Text>}
      {showOffer && !offer && error && <AppButton themeColors={orbitColors} label={t('common.retry', lang)}
        variant="tinted" onPress={() => { setError(null); setReload(value => value + 1); }} />}
    </OrbitHero>
    {sandbox && <TestSubscription account={account} monthly={simulated && paid}
      button={(action, label, variant) => button(action, label, variant, colors)} colors={colors} lang={lang} restored={restored} />}
  </>;
}

export default function PremiumScreen({ navigation }) {
  const scrollRef = useRef(null);
  const reduceMotion = useReducedMotionPreference();
  const [width, setWidth] = useState(0);
  const wide = width >= WIDE_LAYOUT;
  const [price, setPrice] = useState(null);
  const [limits, setLimits] = useState(null);
  const { user, lang, global, schedule } = useScheduleData();
  const { colors } = useAppTheme();
  const { isPremium } = useAccountAccess();
  const copy = key => t(`premium.${key}`, lang);
  const legal = documentType => navigation.navigate('LegalDocument', { documentType });
  return <SettingsScreenLayout title={copy('subscription')} scrollRef={scrollRef} wideContent contentContainerStyle={styles.content}>
    <View onLayout={({ nativeEvent }) => setWidth(Math.floor(nativeEvent.layout.width))}>
      <Membership key={user?.uid || 'guest'} uid={user?.uid} lang={lang} colors={colors} onPrice={setPrice} width={width} />
      <OrbitBenefits navigation={navigation} lang={lang} colors={colors} wide={wide} isPremium={isPremium} />
      <AiLimits lang={lang} colors={colors} limits={limits} />
      <View style={wide && styles.columns}>
        <View style={wide && styles.column}>
          <SettingsGroup title={copy('study_tools')} themeColors={colors}>
            <SettingsRow icon={CheckSquare} label={copy('compare_advanced')} desc={copy('advanced_hint')}
              themeColors={colors} onPress={() => navigation.getParent().navigate('TasksTab')} />
            {[['report', ChartBar], ['bulk', ListChecks]].map(([study, icon]) =>
              <SettingsRow key={study} icon={icon} label={t('study.' + study, lang)} themeColors={colors}
                desc={copy(study + '_hint')} value={!isPremium ? copy('compare_paid') : undefined}
                onPress={isPremium ? () => navigation.getParent().navigate('TasksTab', { study }) : undefined} />)}
          </SettingsGroup>
          {!isPremium && <PremiumDemo lang={lang} colors={colors} />}
        </View>
        <View style={wide && styles.column}>
          <SettingsGroup title={copy('extras')} themeColors={colors}>
            <SettingsRow icon={SquaresFour} label={copy(Platform.OS === 'web' ? 'card_styles' : 'card_widget_styles')}
              themeColors={colors} onPress={() => navigation.navigate('Theme', { panel: 'cards' })} />
            <SettingsRow icon={Shapes} label={copy('extra_icons')} desc={copy('icons_hint')} themeColors={colors}
              onPress={schedule?.id ? () => navigation.navigate('ScheduleEditorScreen', { scheduleId: schedule.id }) : undefined} />
            {supportsAppIcons && <SettingsRow icon={AppWindow} label={copy('exclusive_app_icons')}
              desc={copy('app_icon_packs')}
              themeColors={colors} onPress={() => navigation.navigate('AppIcon')} />}
            <SettingsRow icon={Cloud} label={copy('storage')} desc={copy('storage_limit')}
              themeColors={colors} onPress={() => navigation.navigate('FileLibrary')} />
            {Platform.OS !== 'web' && <SettingsRow icon={Prohibit} label={copy('ads')} themeColors={colors} />}
          </SettingsGroup>
        </View>
      </View>
      {user?.uid && <PremiumUsage key={user.uid + String(isPremium)} uid={user.uid} library={global?.fileLibrary}
        isPremium={isPremium} colors={colors} lang={lang} navigation={navigation} onLimits={setLimits} />}
      <PremiumDetails lang={lang} colors={colors} price={price} limits={limits} />
      {(!user?.uid || price) && !isPremium && <AppButton label={copy('back_to_offer')}
        icon={ArrowUp} iconPosition="end" fullWidth size="lg" themeColors={colors} color="#3F50D9"
        style={styles.backToOffer} onPress={() => scrollRef.current?.scrollTo({ y: 0, animated: !reduceMotion })} />}
      <SettingsGroup themeColors={colors}>
        <SettingsRow themeColors={colors} label={t('settings.about_screen.terms_of_use', lang)}
          icon={FileText} onPress={() => legal('terms')} />
        <SettingsRow themeColors={colors} label={t('settings.about_screen.privacy_policy', lang)}
          icon={ShieldCheck} onPress={() => legal('privacy')} />
      </SettingsGroup>
      <View style={styles.footerArt} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <SleepingPlum />
      </View>
    </View>
  </SettingsScreenLayout>;
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: SPACE.lg },
  headline: { color: '#FFFFFF', fontWeight: '700', fontSize: 23, lineHeight: 28, letterSpacing: -0.7 },
  largeHeadline: { fontSize: 30, lineHeight: 36, letterSpacing: -1 },
  pitch: { color: orbitColors.textColor2, fontSize: 16, lineHeight: 22, marginBottom: SPACE.md },
  status: { ...TYPE.subtitle, color: '#B3FCE6', letterSpacing: 0, borderRadius: RADIUS.pill,
    paddingHorizontal: SPACE.md, paddingVertical: SPACE.xs, backgroundColor: '#1D383E' },
  sandbox: { marginTop: SPACE.lg, borderWidth: StyleSheet.hairlineWidth, borderRadius: RADIUS.surface, overflow: 'hidden' },
  testActions: { gap: SPACE.sm, padding: SPACE.md },
  center: { textAlign: 'center' },
  backToOffer: { maxWidth: 420, width: '100%', alignSelf: 'center', marginBottom: SPACE.xl },
  footerArt: { width: '100%', maxWidth: 264, aspectRatio: 2, alignSelf: 'center' },
  columns: { flexDirection: 'row', gap: SPACE.lg },
  column: { flex: 1 },
});
