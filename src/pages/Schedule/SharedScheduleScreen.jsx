import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, AppState, Linking, Platform, ScrollView, StyleSheet, Text, TouchableOpacity, View, useWindowDimensions } from 'react-native';
import { CaretDown, CaretUp, DownloadSimple, ArrowLeft } from 'phosphor-react-native';
import PlanItWordmark from '../../components/ui/PlanItWordmark';
import SignedOutHeader, { SIGNED_OUT_HEADER_HEIGHT } from '../../components/ui/SignedOutHeader';
import EdgeGradientScrim, { HEADER_FADE_EXTENT } from '../../components/ui/EdgeGradientScrim';
import ScrollEdgeBackground from '../../components/ui/ScrollEdgeBackground';
import SharedScheduleAccessSheet from '../../components/schedule/SharedScheduleAccessSheet';
import { hasLegalAcceptance, recordLegalAcceptance } from '../../services/legalAcceptanceService';
import {
  clearSharedScheduleImport, createSharedScheduleAndroidIntentUrl, createSharedScheduleLink, fetchSharedSchedule,
  getSharedScheduleErrorKey, requestScheduleAccess, prepareSharedScheduleImport, readSharedScheduleImport, subscribeToSharedSchedule,
} from '../../services/shareService';
import { useFocusEffect } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { useTimeFormat } from '../../context/TimeFormatContext';
import { useScheduleActions, useScheduleData } from '../../context/ScheduleProvider';
import useAppTheme from '../../hooks/useAppTheme';
import useScrollEdgeBlur from '../../hooks/useScrollEdgeBlur';
import AppButton from '../../components/ui/AppButton';
import BlymLoader from '../../components/ui/BlymLoader';
import KeyboardAvoidingView from '../../components/ui/KeyboardAvoidingView';
import { sanitizeImportedSchedule } from '../../utils/scheduleValidation';
import { getLocale, t } from '../../utils/i18n';
import { getLegalDocumentBrowserUrl } from '../../utils/legalDocumentLinks';
import SharedSchedulePreview from '../../components/schedule/SharedSchedulePreview';
import ShareAuthor from '../../components/schedule/ShareAuthor';
import { getSharedSchedulePreviewPageWidth } from '../../components/schedule/sharedSchedulePreviewModel';
import { WINDOW_CLASS_BREAKPOINTS } from '../../config/layoutMetrics';
import { createSupportEmailLink, SUPPORT_EMAIL } from '../../config/support';

const SOFT_EDGES = Platform.OS === 'ios';
const isAndroidBrowser = Platform.OS === 'web' && typeof navigator !== 'undefined' && /android/i.test(navigator.userAgent || '');

export default function SharedScheduleScreen({ route, navigation, fallbackRoute, onGuestLogin, onExitGuest }) {
  const clock = useTimeFormat();
  const { lang, user, guest, isLoading, global, schedules } = useScheduleData();
  const edges = useScrollEdgeBlur({ enabled: global?.blur !== false, topGap: 24 });
  const Scroll = SOFT_EDGES ? Animated.ScrollView : ScrollView;
  const { addSchedule, followSchedule, safeLogout } = useScheduleActions();
  const [taskChoice, setTaskChoice] = useState(null);
  const [following, setFollowing] = useState(false);
  const { colors, colorScheme } = useAppTheme();
  const insets = useSafeAreaInsets();
  const code = route.params?.code;
  const normalizedCode = typeof code === 'string' ? code.toUpperCase() : '';
  const subscription = schedules?.find(item => item.liveCode === normalizedCode);
  const [result, setResult] = useState(null);
  const [errorKey, setErrorKey] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(null);
  const [footerHeight, setFooterHeight] = useState(0);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const [legalLinkError, setLegalLinkError] = useState(false);
  const [accessVisible, setAccessVisible] = useState(false);
  const [needsAcceptance, setNeedsAcceptance] = useState(true);
  const [detailsVisible, setDetailsVisible] = useState(false);
  const [reportVisible, setReportVisible] = useState(false);
  const [reportEmailError, setReportEmailError] = useState(false);
  const { width } = useWindowDimensions();
  const desktop = width >= WINDOW_CLASS_BREAKPOINTS.expanded;
  const resumeAttemptRef = useRef(null);
  const busyRef = useRef(false);
  const scopeRef = useRef(null);
  const viewerId = user?.uid;
  const scope = `${user?.uid || (guest ? 'guest' : 'signed-out')}:${code}`;
  scopeRef.current = scope;

  useEffect(() => {
    scopeRef.current = scope;
    resumeAttemptRef.current = null;
    busyRef.current = false;
    setSaving(null);
    setSaved(false);
    setFollowing(false);
    setTaskChoice(null);
    setSaveError(false);
    setAccessVisible(false);
    setReportVisible(false);
    setReportEmailError(false);
    return () => { scopeRef.current = null; };
  }, [scope]);

  useFocusEffect(useCallback(() => {
    let active = true;
    let unsubscribe;
    let loadingTimer;
    setResult(null);
    setErrorKey(null);
    const fail = (error) => {
      if (!active) return;
      clearTimeout(loadingTimer);
      setResult(null);
      setErrorKey(getSharedScheduleErrorKey(error));
    };
    const listen = () => {
      unsubscribe?.();
      clearTimeout(loadingTimer);
      loadingTimer = setTimeout(() => fail(new Error('unavailable')), 15000);
      try {
        unsubscribe = subscribeToSharedSchedule(code, (data) => {
          if (!active) return;
          clearTimeout(loadingTimer);
          setResult({ code, viewerId, data });
          setErrorKey(null);
        }, fail);
      } catch (error) { fail(error); }
    };
    listen();
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') {
        setResult(null);
        setErrorKey(null);
        listen();
      }
    });
    return () => { active = false; clearTimeout(loadingTimer); unsubscribe?.(); subscription.remove(); };
  }, [code, attempt, viewerId, subscription?.id]));

  const shared = result?.code === code && result.viewerId === viewerId ? result.data : null;
  const includeTasks = taskChoice ?? subscription?.includeTasks ?? false;
  const sharedScheduleData = shared?.scheduleData;
  const reportLink = shared && reportVisible ? createSharedScheduleLink(code) : null;
  const reportEmail = reportLink ? createSupportEmailLink(t('share.report_subject', lang), reportLink) : null;
  // The header widens with the content so their edges stay aligned.
  const pageWidth = useMemo(() => sharedScheduleData ? getSharedSchedulePreviewPageWidth(sharedScheduleData) : undefined, [sharedScheduleData]);
  useEffect(() => {
    if (!shared || shared.live) return;
    const expire = () => {
      setResult(null);
      setErrorKey('share.error_expired');
    };
    const remaining = shared.expiresAt - Date.now();
    if (remaining <= 0) { expire(); return; }
    // A share can last 30 days, longer than the maximum JS timeout.
    const timer = setTimeout(remaining > 2147483647 ? () => setAttempt(value => value + 1) : expire, Math.min(remaining, 2147483647));
    return () => clearTimeout(timer);
  }, [shared]);

  // Navigate rather than reset: on web a reset replaces the browser entry, so Back could not return here.
  const openSavedCopy = () => navigation.navigate('MainLayout', { screen: 'Tabs', params: { screen: 'ScheduleTab' } });

  const saveCopy = async (follow = false, tasks = includeTasks, comment) => {
    if (!shared || busyRef.current || saved || scopeRef.current !== scope || ((user || guest) && isLoading)) return;
    busyRef.current = true;
    setSaving(follow ? 'follow' : 'copy');
    setSaveError(false);
    const savingScope = scope;
    try {
      if ((shared.live || shared.requireSignIn) && guest) {
        await prepareSharedScheduleImport(code, { stage: 'auth', scope: null, authView: 'signin', follow: true });
        if (scopeRef.current !== savingScope) return;
        if (await safeLogout() === false) throw new Error('logout_failed');
        if (scopeRef.current === savingScope) onExitGuest();
        return;
      }
      if (!user && !guest) {
        const accepted = await hasLegalAcceptance('entry');
        if (scopeRef.current !== savingScope) return;
        setNeedsAcceptance(!accepted);
        setFollowing(follow);
        await prepareSharedScheduleImport(code, { follow, includeTasks: tasks });
        if (scopeRef.current === savingScope) setAccessVisible(true);
        return;
      }
      if (!shared.live && follow && shared.requireApproval && user?.emailVerified) {
        await requestScheduleAccess(user.uid, shared.id, comment);
        if (scopeRef.current === savingScope) setAttempt(value => value + 1);
        return;
      }
      if (!shared.live && !shared.scheduleData) return;
      if (shared.live && (!user?.emailVerified || (!follow && !shared.scheduleData))) return;
      const targetScope = user ? 'user:' + user.uid : 'guest';
      const intent = await prepareSharedScheduleImport(code, { stage: 'ready', scope: targetScope, follow, includeTasks: tasks });
      if (scopeRef.current !== savingScope) return;
      if (shared.live && follow) {
        const response = await followSchedule(shared.id, tasks, { comment });
        if (response?.access === 'pending' && scopeRef.current === savingScope) {
          await clearSharedScheduleImport(intent.copyId);
          if (scopeRef.current === savingScope) setAttempt(value => value + 1);
          return;
        }
      } else {
        const current = shared.live ? shared : await fetchSharedSchedule(code);
        if (!current.scheduleData) {
          await clearSharedScheduleImport(intent.copyId);
          if (scopeRef.current === savingScope) setAttempt(value => value + 1);
          return;
        }
        const copy = shared.live
          ? await require('../../services/liveScheduleService').copyLiveSchedule(shared.id, tasks, intent.copyId)
          : { ...sanitizeImportedSchedule(current.scheduleData, Date.now(), current.allowFiles ? current.id : undefined), id: intent.copyId };
        if (scopeRef.current !== savingScope) return;
        await addSchedule(copy, { persistLocally: true, select: true });
      }
      if (scopeRef.current !== savingScope) return;
      await clearSharedScheduleImport(intent.copyId);
      if (scopeRef.current !== savingScope) return;
      setSaved(!follow);
      openSavedCopy();
    } catch (error) {
      if (scopeRef.current === savingScope) setSaveError(getSharedScheduleErrorKey(error));
    } finally {
      if (scopeRef.current === savingScope) {
        busyRef.current = false;
        setSaving(null);
      }
    }
  };

  useEffect(() => {
    if (!shared || (!user && !guest) || isLoading || resumeAttemptRef.current === scope) return;
    let active = true;
    (async () => {
      const intent = await readSharedScheduleImport();
      if (!active || !intent || intent.code !== normalizedCode || !['auth', 'ready'].includes(intent.stage)) return;
      const targetScope = user ? 'user:' + user.uid : 'guest';
      if (intent.scope && intent.scope !== targetScope) return;
      resumeAttemptRef.current = scope;
      if (!shared.scheduleData || ((shared.live || shared.requireSignIn) && (guest || intent.stage === 'auth'))) {
        await clearSharedScheduleImport(intent.copyId);
        return;
      }
      await saveCopy(intent.follow === true, intent.includeTasks === true);
    })().catch(() => { if (active) setSaveError('common.action_failed'); });
    return () => { active = false; };
  }, [shared, user?.uid, guest, isLoading, scope, normalizedCode]);

  const continueAccess = async (mode, accepted) => {
    if (((shared?.live || shared?.requireSignIn) && mode === 'guest') || user || guest || busyRef.current || scopeRef.current !== scope || (needsAcceptance && !accepted)) return;
    busyRef.current = true;
    setSaving('access');
    setSaveError(false);
    const continuingScope = scope;
    try {
      const targetScope = mode === 'guest' ? 'guest' : 'entry';
      if (needsAcceptance || mode === 'guest') await recordLegalAcceptance(lang, targetScope);
      if (scopeRef.current !== continuingScope) return;
      if (mode === 'guest') {
        await prepareSharedScheduleImport(code, { stage: 'ready', scope: 'guest' });
        if (scopeRef.current !== continuingScope) return;
        setAccessVisible(false);
        onGuestLogin();
      } else {
        const intent = await prepareSharedScheduleImport(code, { stage: 'auth', authView: mode, scope: null });
        if (scopeRef.current !== continuingScope) return;
        setAccessVisible(false);
        navigation.navigate('Auth', { share: intent.code });
      }
    } catch { setSaveError('common.action_failed'); }
    finally { if (scopeRef.current === continuingScope) { busyRef.current = false; setSaving(null); } }
  };

  const dismiss = async (close) => {
    const current = () => scopeRef.current === scope && navigation.isFocused();
    if (busyRef.current || !current()) return;
    busyRef.current = true;
    try {
      const pending = await readSharedScheduleImport();
      if (!current()) return;
      if (pending?.code === normalizedCode) await clearSharedScheduleImport(pending.copyId);
      if (current()) close();
    } catch {
      if (current()) setSaveError('common.action_failed');
    } finally {
      if (scopeRef.current === scope) busyRef.current = false;
    }
  };

  const closeAccess = () => dismiss(() => setAccessVisible(false));
  const closePreview = () => dismiss(() => {
    if (Platform.OS === 'web') navigation.push(fallbackRoute);
    else if (navigation.canGoBack()) navigation.goBack();
    else navigation.replace(fallbackRoute);
  });

  const openLegalDocument = async (documentType) => {
    setLegalLinkError(false);
    try { await Linking.openURL(getLegalDocumentBrowserUrl(documentType, lang)); }
    catch { setLegalLinkError(true); }
  };

  const openReportEmail = async () => {
    if (!reportEmail) return;
    setReportEmailError(false);
    const reportScope = scope;
    try { await Linking.openURL(reportEmail); }
    catch { if (scopeRef.current === reportScope) setReportEmailError(true); }
  };

  const SharedScheduleFiles = shared?.allowFiles ? require('../../components/attachments/SharedScheduleFiles').default : null;
  const LiveScheduleOptions = shared?.live || (shared?.requireSignIn && !shared.scheduleData) ? require('../../components/schedule/LiveScheduleOptions').default : null;
  const saveLabel = t(saved ? 'share.copy_saved' : 'share.save_copy', lang);
  const saveButton = shared && (!shared.scheduleData || shared.access === 'signin') ? null : <AppButton variant={shared?.live ? 'secondary' : 'primary'} size="md" themeColors={colors} icon={DownloadSimple} label={saveLabel} accessibilityLabel={saveLabel} fullWidth={!desktop}
    disabled={!!saving || saved || !shared || (!!(user || guest) && isLoading)} loading={saving === 'copy'} onPress={() => saveCopy()} />;
  const DetailCaret = detailsVisible ? CaretUp : CaretDown;
  const isDark = colorScheme === 'dark';
  const androidIntentUrl = useMemo(() => {
    if (!isAndroidBrowser || !code) return null;
    try {
      return createSharedScheduleAndroidIntentUrl(code);
    } catch {
      return null;
    }
  }, [code, isAndroidBrowser]);

  const header = (
    <SignedOutHeader style={[pageWidth && { maxWidth: pageWidth }, SOFT_EDGES && { marginTop: insets.top }]} actions={desktop && saveButton}>
      <TouchableOpacity accessibilityRole="button" accessibilityLabel={t('share.back_to_planit', lang)}
        disabled={!!saving} onPress={closePreview} style={styles.backButton}>
        {Platform.OS !== 'web' && <ArrowLeft size={20} color={colors.textColor2} />}
        <PlanItWordmark fontSize={24} color={colors.textColor} isDark={isDark} />
      </TouchableOpacity>
    </SignedOutHeader>
  );

  // On iOS the page scrolls beneath the header and the save button, fading out under them instead of stopping at a line.
  return <KeyboardAvoidingView enabled={!SOFT_EDGES}
    style={[styles.screen, { backgroundColor: colors.backgroundColor, paddingTop: SOFT_EDGES ? 0 : insets.top }]}>
    <StatusBar style={isDark ? 'light' : 'dark'} />
    {!SOFT_EDGES && <View style={[styles.topBar, { borderColor: colors.borderColor }]}>{header}</View>}
    <Scroll {...edges?.scrollProps} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets contentContainerStyle={[
      styles.content,
      { paddingBottom: 32 + (SOFT_EDGES && !desktop ? footerHeight : 0) },
      SOFT_EDGES && { paddingTop: insets.top + SIGNED_OUT_HEADER_HEIGHT + 24 },
      pageWidth && { maxWidth: pageWidth },
    ]} showsVerticalScrollIndicator={false}>
      <View style={styles.heading}>
        <Text style={[styles.eyebrow, { color: colors.accentTextColor }]}>{t('share.read_only', lang)}</Text>
        <Text accessibilityRole="header" style={[styles.title, { color: colors.textColor }]}>{shared?.scheduleData?.name || t('share.open_title', lang)}</Text>
        <Text style={[styles.meta, { color: colors.textColor2 }]}>{t(shared?.live ? 'share.live_tab' : 'share.preview_short', lang)}</Text>
        {shared && <ShareAuthor share={shared} lang={lang} themeColors={colors} style={styles.author} />}
      </View>
      {androidIntentUrl && <View style={[styles.appBanner, { backgroundColor: colors.backgroundColor2, borderColor: colors.borderColor }]}>
        <View style={styles.appBannerText}>
          <Text style={[styles.buttonText, { color: colors.textColor }]}>{t('share.app_banner_title', lang)}</Text>
          <Text style={[styles.meta, { color: colors.textColor2 }]}>{t('share.app_banner_hint', lang)}</Text>
        </View>
        <TouchableOpacity accessibilityRole="link" href={androidIntentUrl}
          style={[styles.button, { borderColor: colors.accentColor }]}>
          <Text style={[styles.buttonText, { color: colors.accentTextColor }]}>{t('share.app_banner_open', lang)}</Text>
        </TouchableOpacity>
      </View>}
      {saveError && <Text accessibilityRole="alert" style={[styles.meta, { color: colors.dangerColor }]}>{t(saveError, lang)}</Text>}
      {errorKey ? <View style={styles.state}>
        <Text accessibilityRole="alert" style={[styles.meta, { color: colors.dangerColor }]}>{t(errorKey, lang)}</Text>
        <AppButton variant="secondary" size="md" themeColors={colors} label={t('common.retry', lang)} accessibilityLabel={t('common.retry', lang)}
          style={styles.retry} onPress={() => setAttempt(value => value + 1)} />
      </View> : !shared ? <View accessibilityRole="progressbar" accessibilityLabel={t('schedule.loading', lang)} style={styles.state}>
        <BlymLoader />
      </View> : <>
        {LiveScheduleOptions && <LiveScheduleOptions key={`${scope}:${shared.access}`} share={shared} includeTasks={includeTasks}
          onSignIn={() => saveCopy(true)} onRefresh={() => setAttempt(value => value + 1)}
          onChange={setTaskChoice} disabled={!!saving || saved || (!!(user || guest) && isLoading)} loading={saving === 'follow'}
          onFollow={comment => saveCopy(true, includeTasks, comment)} themeColors={colors} lang={lang} />}
        {SharedScheduleFiles && <SharedScheduleFiles code={shared.id} schedule={shared.scheduleData}
          themeColors={colors} lang={lang} />}
        {!!shared.scheduleData && <><View style={styles.previewActions}>
          <TouchableOpacity accessibilityRole="button" accessibilityState={{ expanded: detailsVisible }} aria-expanded={detailsVisible}
            onPress={() => setDetailsVisible(value => !value)} style={styles.aboutButton}>
            <Text style={[styles.meta, { color: colors.textColor2 }]}>{t('share.about_schedule', lang)}</Text>
            <DetailCaret size={16} color={colors.textColor2} />
          </TouchableOpacity>
          <TouchableOpacity accessibilityRole="button" accessibilityState={{ expanded: reportVisible }} aria-expanded={reportVisible}
            onPress={() => { setReportEmailError(false); setReportVisible(value => !value); }} style={styles.aboutButton}>
            <Text style={[styles.meta, { color: colors.accentTextColor }]}>{t('share.report_schedule', lang)}</Text>
          </TouchableOpacity>
        </View>
        {detailsVisible && <View style={[styles.info, { backgroundColor: colors.backgroundColor2, borderColor: colors.borderColor }]}>
          {!shared.live && <Text style={[styles.meta, { color: colors.textColor2 }]}>{t('share.available_until', lang, {
            date: clock.dateTime(shared.expiresAt, getLocale(lang)),
          })}</Text>}
          <Text style={[styles.meta, { color: colors.textColor2 }]}>
            {t(shared.live ? (shared.allowTasks ? 'share.live_with_tasks' : 'share.live_classes') : 'share.snapshot_hint', lang)}
          </Text>
          {Platform.OS === 'web' && !isAndroidBrowser && <TouchableOpacity accessibilityRole="link" href={'planit://share/' + encodeURIComponent(code)} style={styles.legalLink}>
            <Text style={{ color: colors.accentTextColor }}>{t('share.open_in_app', lang)}</Text>
          </TouchableOpacity>}
        </View>}
        {reportLink && <View style={[styles.info, { backgroundColor: colors.backgroundColor2, borderColor: colors.borderColor }]}>
          <Text style={[styles.meta, { color: colors.textColor2 }]}>{t('share.report_hint', lang)}</Text>
          <Text selectable style={[styles.meta, { color: colors.textColor }]}>{SUPPORT_EMAIL}</Text>
          <Text selectable style={[styles.meta, { color: colors.textColor }]}>{reportLink}</Text>
          <TouchableOpacity accessibilityRole="link" style={[styles.legalLink, styles.reportEmailLink]}
            {...(Platform.OS === 'web' ? { href: reportEmail, hrefAttrs: { rel: 'noreferrer' } } : { onPress: openReportEmail })}>
            <Text style={[styles.meta, { color: colors.accentTextColor }]}>{t('share.report_open_email', lang)}</Text>
          </TouchableOpacity>
          {reportEmailError && <Text accessibilityRole="alert" style={[styles.meta, { color: colors.dangerColor }]}>
            {t('share.report_email_failed', lang)}
          </Text>}
        </View>}
        <SharedSchedulePreview key={code} schedule={shared.scheduleData} lang={lang} themeColors={colors} /></>}
      </>}
      <View style={[styles.legalLinks, { borderColor: colors.borderColor }]}>
        {['privacy', 'terms'].map(documentType => <TouchableOpacity key={documentType} accessibilityRole="link"
          {...(Platform.OS === 'web' ? { href: getLegalDocumentBrowserUrl(documentType, lang), hrefAttrs: { target: '_blank', rel: 'noopener noreferrer' } }
            : { onPress: () => openLegalDocument(documentType) })} style={styles.legalLink}>
          <Text style={[styles.meta, { color: colors.textColor2 }]}>{t(documentType === 'privacy' ? 'settings.about_screen.privacy_policy' : 'settings.about_screen.terms_of_use', lang)}</Text>
        </TouchableOpacity>)}
      </View>
      {legalLinkError && <Text accessibilityRole="alert" style={[styles.meta, { color: colors.dangerColor }]}>{t('settings.about_screen.link_open_failed', lang)}</Text>}
    </Scroll>
    {SOFT_EDGES && <View pointerEvents="box-none" style={styles.overlayHeader}>
      <EdgeGradientScrim edge="top" color={colors.backgroundColor} height={insets.top + SIGNED_OUT_HEADER_HEIGHT + HEADER_FADE_EXTENT}
        headerTop={insets.top} intensity="header" blurOpacity={edges?.top} />
      {header}
    </View>}
    {!desktop && !!saveButton && (SOFT_EDGES ? (
      <View style={[styles.overlayFooter, { paddingBottom: insets.bottom + 12 }]}
        onLayout={(event) => setFooterHeight(Math.ceil(event.nativeEvent.layout.height))}>
        <ScrollEdgeBackground edge="bottom" color={colors.backgroundColor} />
        {saveButton}
      </View>
    ) : (
      <View style={[styles.footer, { paddingBottom: insets.bottom + 12, backgroundColor: colors.backgroundColor, borderColor: colors.borderColor }]}>{saveButton}</View>
    ))}
    <SharedScheduleAccessSheet following={following} restrictedCopy={shared?.requireSignIn && !shared.live} visible={accessVisible && !user && !guest} onClose={closeAccess} onContinue={continueAccess}
      needsAcceptance={needsAcceptance} busy={!!saving} errorText={saveError ? t(saveError, lang) : null}
      colors={colors} lang={lang} onOpenDocument={openLegalDocument} />
  </KeyboardAvoidingView>;
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  topBar: { borderBottomWidth: StyleSheet.hairlineWidth },
  backButton: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 10 },
  content: { width: '100%', maxWidth: 1280, alignSelf: 'center', padding: 24, gap: 20 },
  heading: { gap: 8 },
  author: { marginTop: 4 },
  eyebrow: { fontSize: 12, fontWeight: '700', letterSpacing: 0.7, textTransform: 'uppercase' },
  title: { fontSize: 30, fontWeight: '700', lineHeight: 38 },
  meta: { fontSize: 14, lineHeight: 21 },
  button: { minHeight: 48, paddingHorizontal: 18, paddingVertical: 12, borderWidth: 1, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  buttonText: { fontSize: 15, fontWeight: '600' },
  previewActions: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 20 },
  aboutButton: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8, alignSelf: 'flex-start' },
  info: { gap: 8, padding: 16, borderWidth: 1, borderRadius: 16 },
  appBanner: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 12, padding: 16, borderWidth: 1, borderRadius: 16 },
  appBannerText: { flexGrow: 1, flexBasis: 200, gap: 4 },
  // As tall as the loader, so the links below stay in place when an error replaces it.
  state: { minHeight: 184, alignItems: 'center', justifyContent: 'center', paddingVertical: 40, gap: 20 },
  retry: { alignSelf: 'center' },
  legalLinks: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 20, borderTopWidth: StyleSheet.hairlineWidth, marginTop: 12 },
  legalLink: { minHeight: 44, justifyContent: 'center', paddingVertical: 10 },
  reportEmailLink: { alignSelf: 'flex-start' },
  footer: { borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: 20, paddingTop: 12 },
  overlayHeader: { position: 'absolute', top: 0, left: 0, right: 0 },
  overlayFooter: { position: 'absolute', bottom: 0, left: 0, right: 0, paddingHorizontal: 20, paddingTop: 12 },
});
