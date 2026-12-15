import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Image, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { LinearGradient } from 'expo-linear-gradient';
import { Check, Moon, Sun } from 'phosphor-react-native';
import SettingsScreenLayout from '../../../../layouts/SettingsScreenLayout';
import SelectionButton from '../../../../components/ui/SelectionButton';
import PackShowcaseCard, {
  DEFAULT_HERO_SIZE,
  HeroPackBackdrop,
  HeroPackForeground,
  getPackHeaderIcon,
  getPackTheme,
  useAmbientClocks,
} from './IconPackShowcase';
import WinterIconShowcase, { WinterBottomLandscape, WinterCardRoofCap, WinterIconCap } from './WinterIconShowcase';
import { useScheduleData } from '../../../../context/ScheduleProvider';
import { useAppDialog } from '../../../../context/AppDialogContext';
import useAppTheme from '../../../../hooks/useAppTheme';
import useReducedMotionPreference from '../../../../hooks/useReducedMotionPreference';
import { APP_ICON_PACKS, APP_ICONS } from '../../../../config/appIcons.cjs';
import { CONTROL_HEIGHT, PRESSED_OPACITY, RADIUS, SHADOW, SPACE, TYPE } from '../../../../config/uiTokens';
import { getAppIconId, onAppIconSwitchError, setAppIcon } from '../../../../services/appIconService';
import { triggerHaptic } from '../../../../utils/haptics';
import { t } from '../../../../utils/i18n';

const PREVIEWS = {
  classic: require('../../../../../assets/app-icons/preview/classic.png'),
  sunset: require('../../../../../assets/app-icons/preview/sunset.png'),
  aurora: require('../../../../../assets/app-icons/preview/aurora.png'),
  neon: require('../../../../../assets/app-icons/preview/neon.png'),
  graphite: require('../../../../../assets/app-icons/preview/graphite.png'),
  ivory: require('../../../../../assets/app-icons/preview/ivory.png'),
  cobalt: require('../../../../../assets/app-icons/preview/cobalt.png'),
  velvet: require('../../../../../assets/app-icons/preview/velvet.png'),
  blueprint: require('../../../../../assets/app-icons/preview/blueprint.png'),
  notebook: require('../../../../../assets/app-icons/preview/notebook.png'),
  chalkboard: require('../../../../../assets/app-icons/preview/chalkboard.png'),
  braun: require('../../../../../assets/app-icons/preview/braun.png'),
  eclipse: require('../../../../../assets/app-icons/preview/eclipse.png'),
  orrery: require('../../../../../assets/app-icons/preview/orrery.png'),
  biolum: require('../../../../../assets/app-icons/preview/biolum.png'),
  matcha: require('../../../../../assets/app-icons/preview/matcha.png'),
  sakura: require('../../../../../assets/app-icons/preview/sakura.png'),
  lavender: require('../../../../../assets/app-icons/preview/lavender.png'),
  amber: require('../../../../../assets/app-icons/preview/amber.png'),
  glacier: require('../../../../../assets/app-icons/preview/glacier.png'),
  terracotta: require('../../../../../assets/app-icons/preview/terracotta.png'),
  stained: require('../../../../../assets/app-icons/preview/stained.png'),
  risograph: require('../../../../../assets/app-icons/preview/risograph.png'),
  origami: require('../../../../../assets/app-icons/preview/origami.png'),
  evergreen: require('../../../../../assets/app-icons/preview/evergreen.png'),
  snowcap: require('../../../../../assets/app-icons/preview/snowcap.png'),
  santa: require('../../../../../assets/app-icons/preview/santa.png'),
  bauble: require('../../../../../assets/app-icons/preview/bauble.png'),
  polaris: require('../../../../../assets/app-icons/preview/polaris.png'),
  gingerbread: require('../../../../../assets/app-icons/preview/gingerbread.png'),
  cocoa: require('../../../../../assets/app-icons/preview/cocoa.png'),
  frost: require('../../../../../assets/app-icons/preview/frost.png'),
};

const DARK_PREVIEWS = {
  ivory: require('../../../../../assets/app-icons/preview/ivory-dark.png'),
  blueprint: require('../../../../../assets/app-icons/preview/blueprint-dark.png'),
  notebook: require('../../../../../assets/app-icons/preview/notebook-dark.png'),
  braun: require('../../../../../assets/app-icons/preview/braun-dark.png'),
  matcha: require('../../../../../assets/app-icons/preview/matcha-dark.png'),
  sakura: require('../../../../../assets/app-icons/preview/sakura-dark.png'),
  lavender: require('../../../../../assets/app-icons/preview/lavender-dark.png'),
  glacier: require('../../../../../assets/app-icons/preview/glacier-dark.png'),
  terracotta: require('../../../../../assets/app-icons/preview/terracotta-dark.png'),
  risograph: require('../../../../../assets/app-icons/preview/risograph-dark.png'),
  origami: require('../../../../../assets/app-icons/preview/origami-dark.png'),
  bauble: require('../../../../../assets/app-icons/preview/bauble-dark.png'),
  cocoa: require('../../../../../assets/app-icons/preview/cocoa-dark.png'),
  frost: require('../../../../../assets/app-icons/preview/frost-dark.png'),
};

const ICON_SIZE = 60;
const HERO_ICON_SIZE = 72;
const RING_GAP = 3;
const CONTINUOUS_CURVE = Platform.OS === 'ios' ? { borderCurve: 'continuous' } : null;

const getPreviewSource = (id, previewDark) => (
  (previewDark && DARK_PREVIEWS[id]) || PREVIEWS[id]
);

function IconTile({
  icon,
  selected,
  switching,
  previewDark,
  reduceMotion,
  lang,
  accentColor,
  textOnAccent,
  labelColor,
  mutedLabelColor,
  badgeBg,
  winterPalette,
  onSelect,
}) {
  const name = t(`settings.app_icon_screen.icons.${icon.id}`, lang);
  const showAdaptiveDot = Platform.OS === 'ios' && icon.hasDistinctDark;

  return (
    <SelectionButton
      testID={`app-icon-${icon.id}`}
      accessibilityRole="radio"
      disabled={switching}
      accessibilityState={{ checked: selected, disabled: switching }}
      aria-checked={selected}
      accessibilityLabel={name}
      onPress={() => onSelect(icon.id)}
      style={({ pressed }) => [
        styles.tile,
        pressed && !reduceMotion && styles.tilePressed,
        pressed && { opacity: PRESSED_OPACITY },
      ]}
    >
      <View style={styles.iconFrame}>
        <View style={[styles.ring, { borderColor: selected ? accentColor : 'transparent' }]}>
          <Image
            source={getPreviewSource(icon.id, previewDark)}
            style={styles.icon}
          />
        </View>
        {winterPalette && <WinterIconCap iconId={icon.id} palette={winterPalette} />}
        {selected && (
          <View
            pointerEvents="none"
            style={[
              styles.checkBadge,
              { backgroundColor: accentColor, borderColor: badgeBg },
            ]}
          >
            <Check size={11} color={textOnAccent} weight="bold" />
          </View>
        )}
        {showAdaptiveDot && !selected && (
          <View
            pointerEvents="none"
            style={[
              styles.adaptivePip,
              {
                backgroundColor: previewDark ? '#18181B' : '#FFFFFF',
                borderColor: badgeBg,
              },
            ]}
          >
            {previewDark
              ? <Moon size={9} color="#93C5FD" weight="fill" />
              : <Sun size={9} color="#F59E0B" weight="fill" />}
          </View>
        )}
      </View>
      <Text
        numberOfLines={2}
        style={[
          styles.label,
          { color: selected ? labelColor : mutedLabelColor },
        ]}
      >
        {name}
      </Text>
    </SelectionButton>
  );
}

export default function AppIconSettings() {
  const { lang } = useScheduleData();
  const { colors: themeColors, colorScheme } = useAppTheme();
  const reduceMotion = useReducedMotionPreference();
  const isFocused = useIsFocused();
  const dialog = useAppDialog();
  const isDarkTheme = colorScheme === 'dark';

  const [selectedId, setSelectedId] = useState(getAppIconId);
  const [switching, setSwitching] = useState(false);
  const iosSwitchInFlight = useRef(false);
  const [previewOverride, setPreviewOverride] = useState(null);
  const [heroSize, setHeroSize] = useState(DEFAULT_HERO_SIZE);

  const heroScale = useRef(new Animated.Value(1)).current;
  const heroRipple = useRef(new Animated.Value(0)).current;
  const prevSelectedRef = useRef(selectedId);
  const clocks = useAmbientClocks(!reduceMotion && isFocused);

  const showIosAppearanceToggle = Platform.OS === 'ios';
  const previewAppearance = previewOverride ?? (isDarkTheme ? 'dark' : 'light');
  const previewDark = showIosAppearanceToggle && previewAppearance === 'dark';

  const selectedMeta = useMemo(() => {
    for (const pack of APP_ICON_PACKS) {
      const icon = pack.icons.find(item => item.id === selectedId);
      if (icon) return { icon, pack };
    }
    return { icon: APP_ICONS[0], pack: APP_ICON_PACKS[0] };
  }, [selectedId]);

  const triggerHeroBurst = useCallback(() => {
    if (reduceMotion) return;
    const useNativeDriver = Platform.OS !== 'web';
    heroScale.setValue(0.88);
    heroRipple.setValue(0);
    Animated.parallel([
      Animated.spring(heroScale, {
        toValue: 1,
        friction: 6,
        tension: 220,
        useNativeDriver,
      }),
      Animated.timing(heroRipple, {
        toValue: 1,
        duration: 520,
        useNativeDriver,
      }),
    ]).start();
  }, [heroRipple, heroScale, reduceMotion]);

  useEffect(() => {
    if (prevSelectedRef.current === selectedId) return;
    prevSelectedRef.current = selectedId;
    triggerHeroBurst();
  }, [selectedId, triggerHeroBurst]);

  const handleHeroPress = useCallback(() => {
    triggerHaptic('selection');
    triggerHeroBurst();
  }, [triggerHeroBurst]);

  const handleHeroLayout = useCallback((event) => {
    const measuredWidth = Math.round(event.nativeEvent.layout.width);
    const measuredHeight = Math.round(event.nativeEvent.layout.height);
    if (measuredWidth > 0 && measuredHeight > 0) {
      setHeroSize(current => (
        Math.abs(current.width - measuredWidth) >= 2 || Math.abs(current.height - measuredHeight) >= 6
          ? { width: measuredWidth, height: measuredHeight }
          : current
      ));
    }
  }, []);

  const showSwitchError = useCallback((error) => {
    setSelectedId(getAppIconId());
    const message = t('settings.app_icon_screen.error', lang);
    const details = __DEV__ && Platform.OS === 'ios' && error
      ? [error.code, error.message].filter(Boolean).join(' · ')
      : '';
    dialog.alert({ title: t('common.error', lang), message: details ? `${message}\n\n${details}` : message });
  }, [dialog, lang]);

  useEffect(() => onAppIconSwitchError(showSwitchError), [showSwitchError]);

  const selectIcon = async (id) => {
    if (switching || iosSwitchInFlight.current || id === selectedId) return;
    iosSwitchInFlight.current = Platform.OS === 'ios';
    setSwitching(true);
    try {
      await setAppIcon(id);
      setSelectedId(getAppIconId());
      triggerHaptic('selection');
    } catch (error) {
      showSwitchError(error);
    } finally {
      iosSwitchInFlight.current = false;
      setSwitching(false);
    }
  };

  const packThemes = useMemo(() => (
    Object.fromEntries(APP_ICON_PACKS.map(pack => [pack.id, getPackTheme(pack.id, isDarkTheme)]))
  ), [isDarkTheme]);

  const selectedIconName = t(`settings.app_icon_screen.icons.${selectedMeta.icon.id}`, lang);
  const selectedPackName = t(`settings.app_icon_screen.packs.${selectedMeta.pack.id}`, lang);
  const isWinterSelected = selectedMeta.pack.theme === 'winter';
  const heroTheme = packThemes[selectedMeta.pack.id] || packThemes.standard;
  const HeroPackIcon = getPackHeaderIcon(selectedMeta.pack.id);

  const rippleStyle = useMemo(() => ({
    opacity: heroRipple.interpolate({
      inputRange: [0, 0.2, 1],
      outputRange: [0, 0.55, 0],
    }),
    transform: [{
      scale: heroRipple.interpolate({
        inputRange: [0, 1],
        outputRange: [0.92, 1.38],
      }),
    }],
  }), [heroRipple]);

  return (
    <SettingsScreenLayout wideContent>
      <View style={styles.container}>
        <View style={[styles.heroSection, isWinterSelected && styles.heroSectionWinter]}>
          <View
            testID="app-icon-hero-card"
            onLayout={handleHeroLayout}
            style={[
              styles.heroCard,
              isWinterSelected && styles.heroCardWinter,
              {
                backgroundColor: heroTheme.fallback,
                borderColor: heroTheme.border,
              },
            ]}
          >
            <LinearGradient
              pointerEvents="none"
              colors={heroTheme.gradient}
              start={{ x: 0.05, y: 0 }}
              end={{ x: 0.95, y: 1 }}
              style={StyleSheet.absoluteFill}
            />
            <HeroPackBackdrop
              packId={selectedMeta.pack.id}
              width={heroSize.width}
              height={heroSize.height}
              isDark={isDarkTheme}
              palette={heroTheme}
              clocks={clocks}
            />
            {isWinterSelected && (
              <WinterBottomLandscape
                width={heroSize.width}
                palette={heroTheme}
                compact
                testID="hero-winter-landscape"
                gradId="winter-hero-drift-front"
              />
            )}
            <View style={styles.heroRow}>
            <View style={styles.heroStage}>
              <Pressable
                testID="app-icon-hero-trigger"
                accessibilityRole="button"
                accessibilityLabel={selectedIconName}
                onPress={handleHeroPress}
                style={styles.heroIconTouch}
              >
                <Animated.View
                  pointerEvents="none"
                  style={[
                    styles.heroRippleRing,
                    { borderColor: heroTheme.accent },
                    rippleStyle,
                  ]}
                />
                <Animated.View
                  style={[
                    styles.heroIconWrap,
                    { backgroundColor: isDarkTheme ? '#18181B' : '#FFFFFF', transform: [{ scale: heroScale }] },
                    Platform.OS === 'web' ? { boxShadow: SHADOW.raised.web } : SHADOW.raised.native,
                  ]}
                >
                  <Image
                    testID="app-icon-hero-preview"
                    source={getPreviewSource(selectedMeta.icon.id, previewDark)}
                    style={styles.heroIcon}
                  />
                </Animated.View>
              </Pressable>
              <Text
                style={[
                  styles.heroAppLabel,
                  { color: heroTheme.subtitle },
                ]}
              >
                PlanIt
              </Text>
            </View>

            <View style={styles.heroInfo}>
              <Text
                style={[
                  styles.heroEyebrow,
                  { color: heroTheme.subtitle },
                ]}
              >
                {t('settings.app_icon_screen.preview_current', lang)}
              </Text>
              <Text
                numberOfLines={1}
                style={[
                  styles.heroTitle,
                  { color: heroTheme.title },
                ]}
              >
                {selectedIconName}
              </Text>
              <View style={styles.heroMetaRow}>
                <View
                  style={[
                    styles.metaPill,
                    {
                      backgroundColor: heroTheme.badgeBg,
                      borderColor: heroTheme.badgeBorder,
                    },
                  ]}
                >
                  <HeroPackIcon size={12} color={heroTheme.badgeText} weight="bold" />
                  <Text
                    style={[
                      styles.metaPillText,
                      { color: heroTheme.badgeText },
                    ]}
                  >
                    {selectedPackName}
                  </Text>
                </View>
                {showIosAppearanceToggle && selectedMeta.icon.hasDistinctDark && (
                  <Text
                    style={[
                      styles.adaptiveCaption,
                      { color: heroTheme.subtitle },
                    ]}
                  >
                    {t('settings.app_icon_screen.adaptive_badge', lang)}
                  </Text>
                )}
              </View>
            </View>
          </View>
            <HeroPackForeground
              packId={selectedMeta.pack.id}
              height={heroSize.height}
              isDark={isDarkTheme}
              palette={heroTheme}
              clocks={clocks}
            />
          </View>
          {isWinterSelected && (
            <WinterCardRoofCap
              width={heroSize.width}
              palette={heroTheme}
              testID="hero-winter-roof-cap"
              gradId="winter-hero-roof-grad"
            />
          )}
        </View>

        {showIosAppearanceToggle && (
          <View style={styles.catalogPreview} testID="app-icon-catalog-preview">
            <Text style={[styles.previewLabel, { color: themeColors.textColor2 }]}>
              {t('settings.app_icon_screen.preview_appearance', lang)}
            </Text>
            <View
              accessibilityRole="radiogroup"
              accessibilityLabel={t('settings.app_icon_screen.preview_appearance', lang)}
              style={[styles.appearanceToggle, {
                backgroundColor: themeColors.backgroundColor2,
                borderColor: themeColors.borderColor,
              }]}
            >
              {['light', 'dark'].map(appearance => {
                const checked = previewAppearance === appearance;
                const label = t(`settings.app_icon_screen.preview_${appearance}`, lang);
                return (
                  <SelectionButton
                    key={appearance}
                    testID={`app-icon-preview-${appearance}`}
                    accessibilityRole="radio"
                    accessibilityLabel={label}
                    accessibilityState={{ checked }}
                    onPress={() => {
                      if (checked) return;
                      triggerHaptic('selection');
                      setPreviewOverride(appearance);
                    }}
                    style={[styles.appearanceOption, checked && { backgroundColor: themeColors.accentColor }]}
                  >
                    <Text style={[styles.previewLabel, {
                      color: checked ? themeColors.textOnAccent : themeColors.textColor,
                    }]}>
                      {label}
                    </Text>
                  </SelectionButton>
                );
              })}
            </View>
          </View>
        )}

        {APP_ICON_PACKS.map((pack) => {
          const packTitle = t(`settings.app_icon_screen.packs.${pack.id}`, lang);
          const palette = packThemes[pack.id];
          if (pack.theme === 'winter') {
            return (
              <WinterIconShowcase
                key={pack.id}
                title={packTitle}
                badgeLabel={t('settings.app_icon_screen.winter_badge', lang)}
                isDark={isDarkTheme}
                palette={palette}
                clocks={clocks}
              >
                <View style={styles.grid} accessibilityRole="radiogroup">
                  {pack.icons.map(icon => (
                    <IconTile
                      key={icon.id}
                      icon={icon}
                      selected={icon.id === selectedId}
                      switching={switching}
                      previewDark={previewDark}
                      reduceMotion={reduceMotion}
                      lang={lang}
                      accentColor={palette.accent}
                      textOnAccent={palette.textOnAccent}
                      labelColor={palette.label}
                      mutedLabelColor={palette.mutedLabel}
                      badgeBg={palette.ringBorderBg}
                      winterPalette={palette}
                      onSelect={selectIcon}
                    />
                  ))}
                </View>
              </WinterIconShowcase>
            );
          }

          return (
            <PackShowcaseCard
              key={pack.id}
              packId={pack.id}
              title={packTitle}
              count={pack.icons.length}
              isDark={isDarkTheme}
              palette={palette}
              clocks={clocks}
            >
              <View style={styles.grid} accessibilityRole="radiogroup">
                {pack.icons.map(icon => (
                  <IconTile
                    key={icon.id}
                    icon={icon}
                    selected={icon.id === selectedId}
                    switching={switching}
                    previewDark={previewDark}
                    reduceMotion={reduceMotion}
                    lang={lang}
                    accentColor={palette.accent}
                    textOnAccent={palette.textOnAccent}
                    labelColor={palette.label}
                    mutedLabelColor={palette.mutedLabel}
                    badgeBg={palette.ringBorderBg}
                    onSelect={selectIcon}
                  />
                ))}
              </View>
            </PackShowcaseCard>
          );
        })}

        {Platform.OS === 'android' && (
          <Text style={[styles.hint, { color: themeColors.textColor2 }]}>
            {t('settings.app_icon_screen.android_hint', lang)}
          </Text>
        )}
      </View>
    </SettingsScreenLayout>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
    paddingHorizontal: SPACE.lg,
    paddingTop: SPACE.xs,
    paddingBottom: SPACE.md,
  },
  heroSection: {
    position: 'relative',
    marginBottom: SPACE.xl,
  },
  heroSectionWinter: {
    paddingTop: 8,
  },
  heroCard: {
    position: 'relative',
    borderRadius: RADIUS.surface,
    ...CONTINUOUS_CURVE,
    borderWidth: 1,
    padding: SPACE.lg,
    overflow: 'hidden',
  },
  heroCardWinter: {
    paddingTop: SPACE.lg + 8,
    paddingBottom: SPACE.lg + 4,
  },
  heroRow: {
    position: 'relative',
    zIndex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACE.lg,
  },
  heroStage: {
    alignItems: 'center',
    gap: 6,
  },
  heroIconTouch: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroRippleRing: {
    position: 'absolute',
    width: HERO_ICON_SIZE,
    height: HERO_ICON_SIZE,
    borderRadius: 18,
    ...CONTINUOUS_CURVE,
    borderWidth: 2,
  },
  heroIconWrap: {
    borderRadius: 18,
    ...CONTINUOUS_CURVE,
  },
  heroIcon: {
    width: HERO_ICON_SIZE,
    height: HERO_ICON_SIZE,
    borderRadius: 18,
    ...CONTINUOUS_CURVE,
  },
  heroAppLabel: {
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 0.1,
  },
  heroInfo: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  heroEyebrow: {
    ...TYPE.section,
    fontSize: 11,
  },
  heroTitle: {
    ...TYPE.title,
    fontSize: 20,
    lineHeight: 26,
  },
  heroMetaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    marginTop: 2,
  },
  metaPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  metaPillText: {
    fontSize: 12,
    fontWeight: '600',
  },
  adaptiveCaption: {
    fontSize: 12,
    fontWeight: '500',
  },
  catalogPreview: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACE.sm,
    marginBottom: SPACE.md,
  },
  previewLabel: {
    fontSize: 13,
    fontWeight: '600',
  },
  appearanceToggle: {
    flexDirection: 'row',
    flexShrink: 1,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: RADIUS.pill,
    padding: SPACE.xs,
  },
  appearanceOption: {
    minHeight: CONTROL_HEIGHT.md,
    minWidth: 76,
    borderRadius: RADIUS.pill,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACE.md,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-start',
    paddingVertical: SPACE.md,
    paddingHorizontal: SPACE.xs,
  },
  tile: {
    width: '25%',
    minWidth: 82,
    maxWidth: 116,
    alignItems: 'center',
    paddingVertical: 8,
    paddingHorizontal: 4,
  },
  tilePressed: {
    transform: [{ scale: 0.96 }],
  },
  iconFrame: {
    position: 'relative',
  },
  ring: {
    padding: RING_GAP,
    borderWidth: 2,
    borderRadius: RADIUS.card + RING_GAP + 2,
    ...CONTINUOUS_CURVE,
  },
  icon: {
    width: ICON_SIZE,
    height: ICON_SIZE,
    borderRadius: RADIUS.card,
    ...CONTINUOUS_CURVE,
  },
  checkBadge: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  adaptivePip: {
    position: 'absolute',
    right: -1,
    bottom: -1,
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: {
    marginTop: 6,
    paddingHorizontal: 2,
    textAlign: 'center',
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600',
  },
  hint: {
    fontSize: 13,
    lineHeight: 18,
    paddingHorizontal: 4,
  },
});
