import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, AppState, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { useIsFocused, usePreventRemove } from '@react-navigation/native';
import { FullWindowOverlay } from 'react-native-screens';
import { LinearGradient } from 'expo-linear-gradient';
import { Check, LockSimple, Moon, Sun } from 'phosphor-react-native';
import AppGlass from '../../../../components/ui/AppGlass';
import BlymLoader from '../../../../components/ui/BlymLoader';
import { useAccountAccess } from '../../AccountAccessContext';
import SettingsScreenLayout from '../../../../layouts/SettingsScreenLayout';
import SelectionButton from '../../../../components/ui/SelectionButton';
import TabSwitcher from '../../../../components/ui/TabSwitcher';
import OrbitGem, { GemSheen } from './GemstoneShowcase';
import GlassOrbs, { GlassReflection } from './LiquidGlassShowcase';
import Balloon, { Fireflies } from './MicroworldsShowcase';
import OrbitIconSheet from './OrbitIconSheet';
import { clipsNativeMotion, detachesHiddenCards } from '../../ambientMotion';
import { useAmbientClocks } from '../../useAmbientClocks';
import PackShowcaseCard, {
  CLOCK_DURATIONS,
  DEFAULT_HERO_SIZE,
  HeroPackBackdrop,
  HeroPackForeground,
  getPackHeaderIcon,
  getPackTheme,
} from './IconPackShowcase';
import WinterIconShowcase, { WinterBottomLandscape, WinterCardRoofCap, WinterIconCap } from './WinterIconShowcase';
import { useScheduleData } from '../../../../context/ScheduleProvider';
import { useAppDialog } from '../../../../context/AppDialogContext';
import useAppTheme from '../../../../hooks/useAppTheme';
import useReducedMotionPreference from '../../../../hooks/useReducedMotionPreference';
import { getOrbitIconVector, getPreviewSource } from '../../../../config/appIconPreviews';
import { APP_ICON_PACKS, APP_ICONS } from '../../../../config/appIcons.cjs';
import { CONTROL_HEIGHT, PRESSED_OPACITY, RADIUS, SHADOW, SPACE, TYPE } from '../../../../config/uiTokens';
import * as appIcons from '../../../../services/appIconService';
import { triggerHaptic } from '../../../../utils/haptics';
import { t } from '../../../../utils/i18n';

const ICON_SIZE = 60;
const HERO_ICON_SIZE = 72;
const SWITCH_CARD_SIZE = 168;
const RING_GAP = 3;
const CONTINUOUS_CURVE = Platform.OS === 'ios' ? { borderCurve: 'continuous' } : null;
const PACK_TILE_WIDTH = 80;
const PACK_ROW_SPACING = SPACE.lg + 2 * SPACE.md;

function buildPackRows(capacity) {
  if (!capacity) return APP_ICON_PACKS.map(pack => [pack]);
  const rows = [];
  let remaining = 0;
  for (const pack of APP_ICON_PACKS) {
    if (pack.icons.length > remaining) {
      rows.push([]);
      remaining = capacity;
    }
    rows[rows.length - 1].push(pack);
    remaining -= pack.icons.length;
  }
  return rows;
}

const packRowKey = row => row.map(pack => pack.id).join('-');

const IconTile = React.memo(function IconTile({
  icon,
  selected,
  locked,
  switching,
  previewDark,
  reduceMotion,
  lang,
  palette,
  winter,
  sheenClock,
  row,
  column,
  Reflection,
  previewing,
  onSelect,
}) {
  const name = t(`settings.app_icon_screen.icons.${icon.id}`, lang);
  const showAdaptiveDot = Platform.OS === 'ios' && icon.hasDistinctDark;

  return (
    <SelectionButton
      testID={`app-icon-${icon.id}`}
      accessibilityRole={locked ? 'button' : 'radio'}
      disabled={switching}
      accessibilityState={{ checked: locked ? undefined : selected, selected: locked ? previewing : undefined, disabled: switching }}
      aria-checked={locked ? undefined : selected}
      accessibilityLabel={locked ? [name, t('settings.app_icon_screen.preview_appearance', lang), t('premium.title', lang)].join(' · ') : name}
      onPress={() => onSelect(icon)}
      style={({ pressed }) => [
        styles.tile,
        (Platform.OS === 'web' || Reflection) && styles.compactTile,
        pressed && !reduceMotion && styles.tilePressed,
        pressed && { opacity: PRESSED_OPACITY },
      ]}
    >
      <View style={styles.iconFrame}>
        <View style={[styles.ring, { borderColor: selected || previewing ? palette.accent : 'transparent' }]}>
          <Image
            source={getPreviewSource(icon.id, previewDark)}
            style={styles.icon}
          />
        </View>
        {Reflection && sheenClock && (
          <Reflection clock={sheenClock} row={row} column={column} size={ICON_SIZE} radius={RADIUS.card} />
        )}
        {winter && <WinterIconCap iconId={icon.id} palette={palette} />}
        {(selected || locked) && (
          <View
            pointerEvents="none"
            style={[
              styles.checkBadge,
              { backgroundColor: palette.accent, borderColor: palette.ringBorderBg },
            ]}
          >
            {selected ? <Check size={11} color={palette.textOnAccent} weight="bold" />
              : <LockSimple size={11} color={palette.textOnAccent} weight="bold" />}
          </View>
        )}
        {showAdaptiveDot && !selected && !locked && (
          <View
            pointerEvents="none"
            style={[
              styles.adaptivePip,
              {
                backgroundColor: previewDark ? '#18181B' : '#FFFFFF',
                borderColor: palette.ringBorderBg,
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
          Reflection && styles.orbitLabel,
          { color: selected || previewing ? palette.label : palette.mutedLabel },
        ]}
      >
        {name}
      </Text>
    </SelectionButton>
  );
});

const ORBIT_ART = {
  gems: { Header: OrbitGem, Reflection: GemSheen },
  glass: { Header: GlassOrbs, Reflection: GlassReflection },
  microworlds: { Header: Balloon, Reflection: Fireflies },
};

const IconPack = React.memo(function IconPack({
  pack, palette, clocks, lang, isDark, isFocused, reduceMotion, previewDark, wide,
  selectedId, switching, locked, previewIcon, decorationColor, onSelect,
}) {
  const title = t(`settings.app_icon_screen.packs.${pack.id}`, lang);
  const artwork = ORBIT_ART[pack.id];
  const winter = pack.theme === 'winter';
  const columns = wide ? pack.icons.length : 4;
  const gridStyle = wide ? styles.wideGrid : (Platform.OS === 'web' || artwork) && styles.fourColumnGrid;
  const handleSelect = useCallback(icon => onSelect(icon, pack), [onSelect, pack]);
  const grid = (
    <View style={[styles.grid, gridStyle]}
      accessibilityRole={locked ? undefined : 'radiogroup'}>
      {pack.icons.map((icon, index) => (
        <IconTile
          key={icon.id}
          icon={icon}
          locked={locked && icon.id !== selectedId}
          previewing={locked && icon === previewIcon}
          Reflection={artwork?.Reflection}
          sheenClock={artwork && !reduceMotion && clocks?.fast}
          row={Math.floor(index / columns)}
          column={index % columns}
          selected={icon.id === selectedId}
          switching={switching}
          previewDark={previewDark}
          reduceMotion={reduceMotion}
          lang={lang}
          palette={palette}
          winter={winter && !!clocks}
          onSelect={handleSelect}
        />
      ))}
    </View>
  );

  if (winter) {
    return (
      <WinterIconShowcase title={title} badgeLabel={t('settings.app_icon_screen.winter_badge', lang)}
        isDark={isDark} palette={palette} clocks={clocks}>
        {grid}
      </WinterIconShowcase>
    );
  }

  return (
    <PackShowcaseCard packId={pack.id} title={title} count={pack.icons.length}
      isDark={isDark} palette={palette} clocks={clocks} decorationColor={decorationColor}
      headerArt={artwork && (
        <artwork.Header tint={decorationColor} palette={palette}
          clocks={clocks} animateChanges={!!clocks && !locked && !reduceMotion && isFocused} />
      )}>
      {grid}
    </PackShowcaseCard>
  );
});

export default function AppIconSettings({ navigation }) {
  const { lang } = useScheduleData();
  const { isPremium } = useAccountAccess();
  const { colors: themeColors, colorScheme } = useAppTheme();
  const reduceMotion = useReducedMotionPreference();
  const isFocused = useIsFocused();
  const dialog = useAppDialog();
  const isDarkTheme = colorScheme === 'dark';

  const [selectedId, setSelectedId] = useState(() => appIcons.getAppIconId());
  const initialSelection = useRef(true);
  const [visiblePacks, setVisiblePacks] = useState([]);
  const [lastPressedByPack, setLastPressedByPack] = useState({});
  const [previewPack, setPreviewPack] = useState(null);
  const [switching, setSwitching] = useState(false);
  const iosSwitchInFlight = useRef(null);
  const [previewOverride, setPreviewOverride] = useState(null);
  const [heroSize, setHeroSize] = useState(DEFAULT_HERO_SIZE);
  const webWidth = Platform.OS === 'web' ? heroSize.width : 0;
  const availableTiles = Math.floor((webWidth - PACK_ROW_SPACING) / PACK_TILE_WIDTH);
  const rowCapacity = availableTiles >= 16 ? 16 : availableTiles >= 12 ? 12 : 0;
  const packRows = useMemo(() => buildPackRows(rowCapacity), [rowCapacity]);

  const changingIcon = Platform.OS === 'ios' && isFocused && switching;
  const progressLabel = changingIcon && t('settings.app_icon_screen.changing', lang);
  usePreventRemove(changingIcon, () => {});

  const [heroScale] = useState(() => new Animated.Value(1));
  const [heroRipple] = useState(() => new Animated.Value(0));
  const prevSelectedRef = useRef(selectedId);
  const clocks = useAmbientClocks(CLOCK_DURATIONS, !reduceMotion && isFocused);
  const showHeroArt = clipsNativeMotion || visiblePacks.length === 0 || visiblePacks.includes(APP_ICON_PACKS[0].id);
  const onViewableItemsChanged = useCallback(({ viewableItems }) => {
    setVisiblePacks(viewableItems.flatMap(({ item }) => item.map(pack => pack.id)));
  }, []);

  const showIosAppearanceToggle = Platform.OS === 'ios';
  const previewAppearance = previewOverride ?? (isDarkTheme ? 'dark' : 'light');
  const previewDark = Platform.OS === 'web' ? isDarkTheme : showIosAppearanceToggle && previewAppearance === 'dark';
  const orbitIconSource = useCallback(id => getOrbitIconVector(id, previewDark), [previewDark]);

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
        isInteraction: false,
      }),
      Animated.timing(heroRipple, {
        toValue: 1,
        duration: 520,
        useNativeDriver,
        isInteraction: false,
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
        current.width !== measuredWidth || Math.abs(current.height - measuredHeight) >= 6
          ? { width: measuredWidth, height: measuredHeight }
          : current
      ));
    }
  }, []);

  const showSwitchError = useCallback((error) => {
    setSelectedId(appIcons.getAppIconId());
    let message = t('settings.app_icon_screen.error', lang);
    if (Platform.OS === 'ios' && error?.code === 'NSPOSIXErrorDomain:35') {
      message = t('settings.app_icon_screen.ios_busy', lang);
    } else if (Platform.OS === 'ios' && error?.code === 'ERR_ICON_MISSING') {
      message = t('settings.app_icon_screen.ios_missing', lang);
    }
    const details = __DEV__ && Platform.OS === 'ios' && error
      ? [error.code, error.message].filter(Boolean).join(' · ')
      : '';
    dialog.alert({ title: t('common.error', lang), message: details ? `${message}\n\n${details}` : message });
  }, [dialog, lang]);

  useEffect(() => {
    if (Platform.OS === 'web') {
      return appIcons.subscribeAppIcon(() => setSelectedId(appIcons.getAppIconId()));
    }
    return appIcons.onAppIconSwitchError(showSwitchError);
  }, [showSwitchError]);
  useEffect(() => {
    if (!isFocused || isPremium) setPreviewPack(null);
    if (isFocused && !initialSelection.current) setSelectedId(appIcons.getAppIconId());
    initialSelection.current = false;
    if (!isFocused || Platform.OS !== 'ios') return;
    const cancel = () => {
      if (!iosSwitchInFlight.current) return;
      iosSwitchInFlight.current.abort();
      iosSwitchInFlight.current = null;
      setSwitching(false);
    };
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'background') cancel();
      if (state === 'active') setSelectedId(appIcons.getAppIconId());
    });
    return () => {
      subscription?.remove();
      cancel();
    };
  }, [isFocused, isPremium]);

  const selectIcon = useCallback(async (icon, pack) => {
    if (switching || iosSwitchInFlight.current || icon.id === selectedId) return;
    if (pack.premium) {
      setLastPressedByPack(previous => ({ ...previous, [pack.id]: icon }));
      if (!isPremium) {
        setPreviewPack(pack);
        return;
      }
    }
    const request = Platform.OS === 'ios' ? new AbortController() : null;
    iosSwitchInFlight.current = request;
    setSwitching(true);
    try {
      await appIcons.setAppIcon(icon.id, isPremium, request?.signal);
      if (request?.signal.aborted) return;
      setSelectedId(appIcons.getAppIconId());
      triggerHaptic('selection');
    } catch (error) {
      if (!request?.signal.aborted) showSwitchError(error);
    } finally {
      if (iosSwitchInFlight.current === request) {
        iosSwitchInFlight.current = null;
        setSwitching(false);
      }
    }
  }, [isPremium, selectedId, showSwitchError, switching]);

  const packThemes = useMemo(() => (
    Object.fromEntries(APP_ICON_PACKS.map(pack => [pack.id, getPackTheme(pack.id, isDarkTheme)]))
  ), [isDarkTheme]);

  const selectedIconName = t(`settings.app_icon_screen.icons.${selectedMeta.icon.id}`, lang);
  const previewIcon = previewPack && lastPressedByPack[previewPack.id];
  const HeroArtwork = ORBIT_ART[selectedMeta.pack.id]?.Header;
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

  const renderPack = pack => {
    const locked = pack.premium && !isPremium;
    const decoration = lastPressedByPack[pack.id] ?? (pack === selectedMeta.pack ? selectedMeta.icon : pack.icons[0]);
    return (
      <IconPack
        pack={pack}
        wide={webWidth >= 800}
        palette={packThemes[pack.id]}
        clocks={clipsNativeMotion || visiblePacks.includes(pack.id) ? clocks : null}
        lang={lang}
        isDark={isDarkTheme}
        isFocused={isFocused}
        reduceMotion={reduceMotion}
        previewDark={previewDark}
        selectedId={selectedId}
        switching={switching}
        locked={locked}
        previewIcon={pack === previewPack ? previewIcon : null}
        decorationColor={decoration.previewColor}
        onSelect={selectIcon}
      />
    );
  };

  const settings = (
    <SettingsScreenLayout
      wideContent
      contentContainerStyle={styles.container}
      listProps={{
        data: packRows,
        keyExtractor: packRowKey,
        renderItem: ({ item: row }) => row.length === 1 ? renderPack(row[0]) : (
          <View style={styles.packRow}>
            {row.map(pack => (
              <View key={pack.id} style={{ flex: pack.icons.length, minWidth: 0 }}>
                {renderPack(pack)}
              </View>
            ))}
          </View>
        ),
        initialNumToRender: 2,
        maxToRenderPerBatch: 1,
        // Native cards stay mounted, because rebuilding their SVG views stalls scrolling.
        ...(clipsNativeMotion ? { removeClippedSubviews: detachesHiddenCards } : { onViewableItemsChanged }),
        ListFooterComponent: (
          <View style={styles.footer}>
            {Platform.OS === 'android' && (
              <Text style={[styles.hint, { color: themeColors.textColor2 }]}>
                {t('settings.app_icon_screen.android_hint', lang)}
              </Text>
            )}
          </View>
        ),
      }}
    >
      <View style={styles.header}>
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
            {showHeroArt && (
              <HeroPackBackdrop
                packId={selectedMeta.pack.id}
                decorationColor={selectedMeta.icon.previewColor}
                width={heroSize.width}
                height={heroSize.height}
                isDark={isDarkTheme}
                palette={heroTheme}
                clocks={clocks}
              />
            )}
            {showHeroArt && HeroArtwork && (
              <HeroArtwork tint={selectedMeta.icon.previewColor} palette={heroTheme} clocks={clocks} compact />
            )}
            {showHeroArt && isWinterSelected && (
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
            {showHeroArt && (
              <HeroPackForeground
                packId={selectedMeta.pack.id}
                height={heroSize.height}
                isDark={isDarkTheme}
                palette={heroTheme}
                clocks={clocks}
              />
            )}
          </View>
          {showHeroArt && isWinterSelected && (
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
            <TabSwitcher
              tabs={[
                { id: 'light', label: t('settings.app_icon_screen.preview_light', lang) },
                { id: 'dark', label: t('settings.app_icon_screen.preview_dark', lang) },
              ]}
              activeTab={previewAppearance}
              onTabPress={setPreviewOverride}
              themeColors={themeColors}
              style={styles.appearanceToggle}
            />
          </View>
        )}
      </View>
    </SettingsScreenLayout>
  );

  return (
    <>
      {settings}
      {!isPremium && isFocused && (
        <OrbitIconSheet
          icon={previewIcon}
          icons={previewPack?.icons}
          getSource={orbitIconSource}
          lang={lang}
          onClose={() => setPreviewPack(null)}
          onShowPremium={() => navigation.navigate('Premium', undefined, { pop: true })}
        />
      )}
      {changingIcon && (
        <FullWindowOverlay>
          <View
            pointerEvents="box-only"
            accessible
            accessibilityRole="progressbar"
            accessibilityLabel={progressLabel}
            accessibilityState={{ busy: true }}
            style={[styles.switchOverlay, { backgroundColor: themeColors.scrimColor }]}
          >
            <AppGlass variant="prominent" borderRadius={36} elevated style={styles.switchCard}>
              <BlymLoader size={88} />
              <Text style={[styles.switchLabel, { color: themeColors.textColor }]}>{progressLabel}</Text>
            </AppGlass>
          </View>
        </FullWindowOverlay>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  switchOverlay: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    padding: SPACE.xl,
  },
  switchCard: {
    width: SWITCH_CARD_SIZE,
    minHeight: SWITCH_CARD_SIZE,
    justifyContent: 'center',
    alignItems: 'center',
    padding: SPACE.md,
    gap: SPACE.md,
  },
  switchLabel: {
    ...TYPE.label,
    textAlign: 'center',
  },
  container: {
    paddingHorizontal: Platform.OS === 'web' ? SPACE.md : SPACE.lg,
  },
  header: {
    paddingTop: SPACE.xs,
  },
  footer: {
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
    width: 164,
    maxWidth: '100%',
    minHeight: CONTROL_HEIGHT.md,
    justifyContent: 'center',
    marginBottom: 0,
  },
  packRow: {
    flexDirection: 'row',
    gap: SPACE.lg,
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
    flexShrink: Platform.OS === 'web' ? 1 : 0,
    alignItems: 'center',
    paddingVertical: 8,
    paddingHorizontal: 4,
  },
  wideGrid: {
    flexWrap: 'nowrap',
    justifyContent: 'center',
  },
  fourColumnGrid: {
    width: '100%',
    maxWidth: 472,
    alignSelf: 'center',
  },
  compactTile: {
    minWidth: 68,
    paddingHorizontal: 0,
  },
  orbitLabel: {
    fontSize: 11.5,
    paddingHorizontal: 0,
  },
  tilePressed: {
    transform: [{ scale: 0.96 }],
  },
  iconFrame: {
    position: 'relative',
    justifyContent: 'center',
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
