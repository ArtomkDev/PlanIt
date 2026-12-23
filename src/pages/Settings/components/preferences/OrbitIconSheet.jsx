import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { Image } from 'expo-image';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { CalendarDots, CheckSquare, Cloud, Palette, Prohibit, Sparkle, Timer } from 'phosphor-react-native';
import Svg, { Circle, Ellipse, G } from 'react-native-svg';
import AppButton from '../../../../components/ui/AppButton';
import BottomSheet, { SheetScrollView } from '../../../../components/ui/BottomSheet';
import CloseButton from '../../../../components/ui/CloseButton';
import { APP_ICONS } from '../../../../config/appIcons.cjs';
import { getFittedSheetSnapPoints, getSafeBottomPadding, getSheetUsableHeight, SHEET_HANDLE_HEIGHT } from '../../../../config/layoutMetrics';
import { CONTROL_HEIGHT, SHADOW, SPACE, SURFACE, TYPE } from '../../../../config/uiTokens';
import { useBottomSheetPresentation } from '../../../../context/BottomSheetPresentationContext';
import { useScheduleData, useScheduleSync } from '../../../../context/ScheduleProvider';
import useAppTheme from '../../../../hooks/useAppTheme';
import { COMMAND_LIMITS, requestTaskAssistant, taskAssistantEnabled } from '../../../../services/taskAssistantService';
import { t } from '../../../../utils/i18n';
import { useAccountAccess } from '../../AccountAccessContext';

const orbitIconCount = APP_ICONS.filter(icon => icon.premium).length;
const PREVIEW_HEIGHT = 104;
const BENEFIT_ICON_SIZE = 24;
const benefitRows = taskAssistantEnabled ? 6 : 5;
const showAdsBenefit = Platform.OS === 'android';
const benefitGaps = benefitRows - 1 + (showAdsBenefit ? 1 : 0);
const introHeight = TYPE.display.lineHeight + TYPE.body.lineHeight + 2 * SPACE.xs + 2 * SPACE.xl;
const bodyHeightWithoutGaps = introHeight + benefitRows * (TYPE.subtitle.lineHeight + 1 + TYPE.caption.lineHeight)
  + (showAdsBenefit ? BENEFIT_ICON_SIZE : 0);

function IconPreview({ icons, iconId, getSource, color, compact }) {
  const index = icons.findIndex(icon => icon.id === iconId);
  const previous = icons[(index + icons.length - 1) % icons.length];
  const next = icons[(index + 1) % icons.length];
  return (
    <View style={[styles.art, compact && styles.compactArt]} pointerEvents="none"
      accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Svg width={264} height={104} viewBox="0 0 264 104" style={StyleSheet.absoluteFill}>
        <G transform="rotate(-15 132 52)">
          <Ellipse cx={132} cy={52} rx={120} ry={23} stroke={color} strokeOpacity={0.28} fill="none" />
          <Circle cx={19} cy={44} r={3} fill={color} opacity={0.55} />
          <Circle cx={228} cy={38} r={2.5} fill={color} opacity={0.7} />
        </G>
      </Svg>
      <Image source={getSource(previous.id)} accessible={false} style={[styles.side, styles.left]} />
      <Image source={getSource(next.id)} accessible={false} style={[styles.side, styles.right]} />
      <View style={styles.featured}>
        <Image testID="app-icon-premium-preview" source={getSource(iconId)} accessible={false} style={styles.gem} />
      </View>
    </View>
  );
}

function Benefit({ icon: Icon, title, detail, colors }) {
  return (
    <View style={styles.benefit} accessible>
      <Icon size={BENEFIT_ICON_SIZE} weight="duotone" color={colors.accentTextColor} />
      <View style={styles.caption}>
        <Text style={[styles.title, { color: colors.textColor }]}>{title}</Text>
        {!!detail && <Text style={[styles.detail, { color: colors.textColor2 }]}>{detail}</Text>}
      </View>
    </View>
  );
}

export default function OrbitIconSheet({ icon, ...props }) {
  const { user } = useScheduleData();
  const { isOnline } = useScheduleSync();
  const uid = user?.emailVerified ? user.uid : null;
  const [verified, setVerified] = useState(null);

  useEffect(() => {
    if (!taskAssistantEnabled || !uid || !isOnline) return;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    requestTaskAssistant(uid, controller.signal).then(({ quota }) => {
      if (!controller.signal.aborted) setVerified({ uid, limits: quota.limits ?? COMMAND_LIMITS });
    }).catch(() => {
      // A quota check can fail offline. The reset periods still apply without exact counts.
      if (!controller.signal.aborted) setVerified(null);
    }).finally(() => clearTimeout(timer));
    return () => { clearTimeout(timer); controller.abort(); };
  }, [uid, isOnline]);

  if (!icon) return null;
  let limits = COMMAND_LIMITS;
  if (uid) limits = verified?.uid === uid ? verified.limits : null;
  return <OrbitOffer key={uid} icon={icon} initialLimits={limits} {...props} />;
}

const BenefitList = React.memo(function BenefitList({ lang, colors, compact, limits }) {
  const copy = (key, params) => t('settings.app_icon_screen.orbit.' + key, lang, params);
  return (
    <View style={[styles.benefits, compact && styles.compactBenefits]}>
      {taskAssistantEnabled && (
        <Benefit colors={colors} icon={Sparkle}
          title={limits ? copy('daily', { count: limits.premium }) : copy('daily_reset')}
          detail={limits ? copy('free_daily', { count: limits.free }) : copy('free_daily_reset')} />
      )}
      <Benefit colors={colors} icon={Cloud} title={t('premium.storage', lang)} detail={copy('storage')} />
      <Benefit colors={colors} icon={CalendarDots} title={copy('plan')} detail={copy(taskAssistantEnabled ? 'replan' : 'first_plan')} />
      <Benefit colors={colors} icon={CheckSquare} title={copy('tasks')} detail={copy('tools')} />
      <Benefit colors={colors} icon={Timer} title={t('premium.compare_focus', lang)} detail={copy('report')} />
      <Benefit colors={colors} icon={Palette} title={copy('appearance')} detail={copy('customize')} />
      {showAdsBenefit && <Benefit colors={colors} icon={Prohibit} title={t('premium.ads', lang)} />}
    </View>
  );
});

function OrbitOffer({ icons, icon, getSource, lang, onClose, onShowPremium, initialLimits }) {
  const { id: iconId, previewColor } = icon;
  // A late quota response belongs to the next opening. Keep the current offer stable.
  const [limits] = useState(initialLimits);
  const sheet = useRef(null);
  const offerRequested = useRef(false);
  const { height, width, fontScale } = useWindowDimensions();
  const { colors } = useAppTheme();
  const { account, checkingAccess, purchasePending } = useAccountAccess();
  const now = Date.now();
  const trial = account?.trialAvailable && !checkingAccess && !purchasePending
    && !(account.restrictedUntil > now || account.devPendingUntil > now);
  const insets = useSafeAreaInsets();
  const { usesDialogs } = useBottomSheetPresentation();
  const bottom = usesDialogs ? SPACE.lg : getSafeBottomPadding(insets.bottom);
  const estimatedBody = bodyHeightWithoutGaps + benefitGaps * SPACE.lg;
  const estimatedFooter = CONTROL_HEIGHT.lg + SPACE.md + bottom + StyleSheet.hairlineWidth
    + (trial ? SPACE.sm + TYPE.caption.lineHeight : 0);
  const available = getSheetUsableHeight(height, insets.top);
  const compact = fontScale > 1.2 || available < SHEET_HANDLE_HEIGHT + PREVIEW_HEIGHT + estimatedBody + estimatedFooter;
  const headerHeight = compact ? 68 : PREVIEW_HEIGHT;
  const [bodyHeight, setBodyHeight] = useState(compact ? bodyHeightWithoutGaps + benefitGaps * SPACE.md : estimatedBody);
  const [footerHeight, setFooterHeight] = useState(estimatedFooter);
  const border = usesDialogs ? StyleSheet.hairlineWidth * 2 : 0;
  const sizing = getFittedSheetSnapPoints({
    contentHeight: SHEET_HANDLE_HEIGHT + headerHeight + bodyHeight + footerHeight + border,
    windowHeight: height,
    topInset: insets.top,
    initialMaxRatio: 1,
  });

  const name = t('settings.app_icon_screen.icons.' + iconId, lang);
  const title = t('premium.title', lang);
  const closeLabel = t('common.close', lang);
  const dismiss = useCallback(() => sheet.current?.close(), []);
  const showOffer = () => {
    offerRequested.current = true;
    dismiss();
  };
  const handleClose = () => {
    onClose();
    if (offerRequested.current) onShowPremium();
  };

  // BottomSheet uses these elements to create its handle component. Keep it mounted during layout updates.
  const header = useMemo(() => (
    <View style={[styles.header, { height: headerHeight }]}>
      <IconPreview icons={icons} iconId={iconId} getSource={getSource} compact={compact} color={previewColor} />
      <CloseButton themeColors={colors} variant="plain" color={colors.textColor}
        style={styles.close} accessibilityLabel={closeLabel} onPress={dismiss} />
    </View>
  ), [closeLabel, colors, compact, dismiss, getSource, headerHeight, iconId, icons, previewColor]);
  const wash = useMemo(() => (
    <LinearGradient style={StyleSheet.absoluteFill} colors={[previewColor + '59', previewColor + '30', previewColor + '00']} />
  ), [previewColor]);

  return (
    <BottomSheet ref={sheet} visible onClose={handleClose} testID="app-icon-orbit-sheet"
      snapPoints={sizing.snapPoints} initialSnapIndex={sizing.initialSnapIndex} maxWidth={SURFACE.dialogWidth.sm}
      backgroundColor={colors.backgroundColor2} handleColor={colors.textColor2} header={header} headerBackground={wash}
      accessibilityLabel={title} closeAccessibilityLabel={closeLabel}>
      <SheetScrollView style={styles.scroll} contentContainerStyle={[styles.content, width < 380 && styles.narrow]}
        onContentSizeChange={(_, nextHeight) => { if (nextHeight > 0) setBodyHeight(nextHeight); }}>
        <View style={styles.intro}>
          <Text style={[styles.heading, { color: colors.textColor }]} accessibilityRole="header">{title}</Text>
          <Text style={[styles.subtitle, { color: colors.textColor2 }]}>
            {t('settings.app_icon_screen.orbit.icons', lang, { name, count: orbitIconCount - 1 })}
          </Text>
        </View>
        <BenefitList lang={lang} colors={colors} compact={compact} limits={limits} />
      </SheetScrollView>
      <View style={[styles.footer, { paddingBottom: bottom, borderTopColor: colors.borderColor }]}
        onLayout={({ nativeEvent: { layout } }) => { if (layout.height > 0) setFooterHeight(layout.height); }}>
        <AppButton fullWidth size="lg" themeColors={colors}
          label={t(trial ? 'premium.try' : 'premium.view_subscription', lang)} onPress={showOffer} />
        {trial && <Text style={[styles.detail, styles.trial, { color: colors.textColor2 }]}>{t('premium.no_card', lang)}</Text>}
      </View>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  header: { alignItems: 'center', justifyContent: 'center' },
  close: { position: 'absolute', top: 0, right: SPACE.md },
  art: { width: 264, height: PREVIEW_HEIGHT, alignItems: 'center', justifyContent: 'center' },
  compactArt: { transform: [{ scale: 0.72 }] },
  side: { position: 'absolute', top: 25, width: 60, height: 60, borderRadius: 15 },
  left: { left: 49, transform: [{ rotate: '-12deg' }] },
  right: { right: 49, transform: [{ rotate: '12deg' }] },
  featured: {
    borderRadius: 20,
    ...(Platform.OS === 'web' ? { boxShadow: SHADOW.raised.web } : SHADOW.raised.native),
  },
  gem: { width: 80, height: 80, borderRadius: 20, ...(Platform.OS === 'ios' && { borderCurve: 'continuous' }) },
  scroll: { flex: 1 },
  content: { paddingHorizontal: SPACE.xl, paddingBottom: SPACE.xl },
  narrow: { paddingHorizontal: SPACE.lg },
  intro: { alignItems: 'center', gap: SPACE.xs, marginTop: SPACE.xs, marginBottom: SPACE.xl },
  heading: { ...TYPE.display, letterSpacing: -0.8, textAlign: 'center' },
  subtitle: { ...TYPE.body, textAlign: 'center' },
  benefits: { gap: SPACE.lg },
  compactBenefits: { gap: SPACE.md },
  benefit: { flexDirection: 'row', alignItems: 'center', gap: SPACE.md },
  caption: { flex: 1, gap: 1 },
  title: { ...TYPE.subtitle, fontWeight: '600', letterSpacing: -0.2 },
  detail: { ...TYPE.caption, fontWeight: '400' },
  footer: { paddingTop: SPACE.md, paddingHorizontal: SPACE.lg, borderTopWidth: StyleSheet.hairlineWidth, gap: SPACE.sm },
  trial: { textAlign: 'center' },
});
