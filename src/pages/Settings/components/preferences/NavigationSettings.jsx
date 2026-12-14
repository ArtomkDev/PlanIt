import React from 'react';
import { Platform, Pressable, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { LinearGradient } from 'expo-linear-gradient';
import { CalendarDots, CaretRight, Check, CheckSquare, GearSix, WarningCircle } from 'phosphor-react-native';
import SettingsScreenLayout from '../../../../layouts/SettingsScreenLayout';
import AppGlass from '../../../../components/ui/AppGlass';
import AppSwitch from '../../../../components/ui/AppSwitch';
import SectionLabel from '../../../../components/ui/SectionLabel';
import { useScheduleActions, useScheduleData, useScheduleLayout } from '../../../../context/ScheduleProvider';
import { useSettingsPresentation } from '../../../../layouts/SettingsPresentationContext';
import SettingsGroup from '../../../../components/ui/SettingsKit/SettingsGroup';
import SettingsRow from '../../../../components/ui/SettingsKit/SettingsRow';
import themes from '../../../../config/themes';
import { t } from '../../../../utils/i18n';
import {
  LIQUID_GLASS_NAVIGATION_STYLE,
  NAVIGATION_METRICS,
  getAvailableNavigationStyleKeys,
  resolveNavigationStyle,
} from '../../../../navigation/navigationMetrics';
import { triggerHaptic } from '../../../../utils/haptics';

const hexToRgba = (color, opacity) => {
  if (typeof color !== 'string' || !color.startsWith('#')) {
    return color;
  }

  const hex = color.replace('#', '');
  const normalized = hex.length === 3
    ? hex.split('').map((char) => char + char).join('')
    : hex.slice(0, 6);
  const intValue = Number.parseInt(normalized, 16);

  if (Number.isNaN(intValue)) {
    return color;
  }

  const r = (intValue >> 16) & 255;
  const g = (intValue >> 8) & 255;
  const b = intValue & 255;
  return `rgba(${r}, ${g}, ${b}, ${opacity})`;
};

function NavigationPreview({ variant, showLabels, themeColors, mode, lang }) {
  const isDark = mode === 'dark' || mode === 'oled';
  const metrics = NAVIGATION_METRICS[variant] || NAVIGATION_METRICS.classic;
  const scale = 0.84;
  const isFloating = variant === 'floating';
  const isLiquidGlass = variant === 'liquidGlass';
  const isAttached = !isFloating && !isLiquidGlass;
  const previewBarHeight = isLiquidGlass
    ? (showLabels ? 50 : 44)
    : Math.round((showLabels ? metrics.heightWithLabels : metrics.heightIconsOnly) * scale);
  const previewRadius = isLiquidGlass ? 25 : isFloating ? 20 : 0;

  const activeIconColor = Platform.OS === 'ios' ? themeColors.accentTextColor : themeColors.accentColor;
  const activeLabelColor = themeColors.accentTextColor;
  const inactiveColor = isLiquidGlass
    ? (isDark ? 'rgba(255,255,255,0.78)' : 'rgba(15,23,42,0.72)')
    : themeColors.textColor2;

  const secondaryCardColors = isDark
    ? ['#1D4ED8', '#0EA5E9']
    : ['#3B82F6', '#06B6D4'];
  const lowerCardColors = isDark
    ? ['#6D28D9', '#A855F7']
    : ['#8B5CF6', '#EC4899'];

  const renderTabItems = () => (
    <>
      <View style={styles.previewItem}>
        {variant === 'classic' && (
          <View
            style={[
              styles.classicTopIndicator,
              { backgroundColor: themeColors.accentColor },
            ]}
          />
        )}
        {isFloating && (
          <View
            style={[
              styles.floatingActivePill,
              {
                height: showLabels ? 34 : 30,
                backgroundColor: hexToRgba(themeColors.accentColor, isDark ? 0.22 : 0.16),
                borderColor: hexToRgba(themeColors.accentColor, isDark ? 0.34 : 0.24),
              },
            ]}
          />
        )}
        {isLiquidGlass && (
          <View
            style={[
              styles.liquidGlassActiveLens,
              {
                height: showLabels ? 40 : 34,
                backgroundColor: isDark ? 'rgba(255,255,255,0.13)' : 'rgba(255,255,255,0.68)',
                borderColor: isDark ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.9)',
              },
            ]}
          />
        )}
        <View style={styles.previewItemStack}>
          <CalendarDots size={16} color={activeIconColor} weight="fill" />
          {showLabels && (
            <Text numberOfLines={1} style={[styles.previewLabel, { color: activeLabelColor }]}>
              {t('common.schedule', lang)}
            </Text>
          )}
          {variant === 'dot' && (
            <View style={[styles.dotIndicator, { backgroundColor: themeColors.accentColor }]} />
          )}
        </View>
      </View>

      <View style={styles.previewItem}>
        <View style={styles.previewItemStack}>
          <View style={styles.previewBadgeAnchor}>
            <CheckSquare size={16} color={inactiveColor} />
            {isLiquidGlass && (
              <View style={[styles.previewMiniBadge, { backgroundColor: themeColors.dangerFill }]}>
                <Text style={[styles.previewMiniBadgeText, { color: themeColors.onDanger }]}>3</Text>
              </View>
            )}
          </View>
          {showLabels && (
            <Text numberOfLines={1} style={[styles.previewLabel, { color: inactiveColor }]}>
              {t('common.tasks', lang)}
            </Text>
          )}
        </View>
      </View>

      <View style={styles.previewItem}>
        <View style={styles.previewItemStack}>
          <GearSix size={16} color={inactiveColor} />
          {showLabels && (
            <Text numberOfLines={1} style={[styles.previewLabel, { color: inactiveColor }]}>
              {t('common.settings', lang)}
            </Text>
          )}
        </View>
      </View>
    </>
  );

  return (
    <View style={[styles.previewCanvas, { backgroundColor: themeColors.backgroundColor, borderColor: themeColors.borderColor }]}>
      {/* Realistic mini feed extending behind the navigation bar so glass translucency and refraction are truthful. */}
      <View style={styles.previewContent}>
        <LinearGradient
          colors={secondaryCardColors}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.previewHeroCard}
        >
          <View style={[styles.previewCardLine, { width: '48%', backgroundColor: 'rgba(255,255,255,0.86)' }]} />
          <View style={[styles.previewCardLine, { width: '74%', backgroundColor: 'rgba(255,255,255,0.48)' }]} />
        </LinearGradient>

        <LinearGradient
          colors={lowerCardColors}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.previewUnderCard}
        >
          <View style={[styles.previewCardLine, { width: '62%', backgroundColor: 'rgba(255,255,255,0.72)' }]} />
          <View style={[styles.previewCardLine, { width: '40%', backgroundColor: 'rgba(255,255,255,0.38)' }]} />
        </LinearGradient>
      </View>

      {isLiquidGlass ? (
        <View
          style={[
            styles.previewBarShadow,
            styles.previewLiquidShadow,
            {
              height: previewBarHeight,
              left: 12,
              right: 12,
              bottom: 8,
            },
          ]}
        >
          <AppGlass
            variant="chrome"
            glassStyle="regular"
            borderRadius={previewRadius}
            elevated
            themeColors={themeColors}
            mode={mode}
            style={[styles.previewBar, styles.previewLiquidBar]}
          >
            {renderTabItems()}
          </AppGlass>
        </View>
      ) : (
        <View
          style={[
            styles.previewBarShadow,
            isFloating && styles.previewFloatingShadow,
            {
              height: previewBarHeight,
              left: isFloating ? 14 : 0,
              right: isFloating ? 14 : 0,
              bottom: isFloating ? 8 : 0,
              borderRadius: previewRadius,
              backgroundColor: themeColors.backgroundColor2,
            },
          ]}
        >
          <View
            style={[
              styles.previewBar,
              {
                borderRadius: previewRadius,
                backgroundColor: isFloating
                  ? hexToRgba(themeColors.backgroundColor2, isDark ? 0.94 : 0.96)
                  : themeColors.backgroundColor2,
                borderColor: themeColors.borderColor,
              },
              isAttached ? styles.previewAttachedBar : styles.previewFloatingBar,
            ]}
          >
            {renderTabItems()}
          </View>
        </View>
      )}
    </View>
  );
}

export default function NavigationSettings() {
  const { embedded } = useSettingsPresentation();
  return embedded ? <SidebarPreferences /> : <BottomBarPreferences />;
}

function SidebarPreferences() {
  return (
    <SettingsScreenLayout contentContainerStyle={styles.container}>
      <SidebarOptions />
    </SettingsScreenLayout>
  );
}

export function SidebarOptions() {
  const { global, lang } = useScheduleData();
  const { sidebarPreference, setSidebarPreference } = useScheduleLayout();
  const themeColors = themes.getColors(...(global?.theme || ['light', 'blue']));
  return (
    <SettingsGroup title={t('settings.layer.sidebar', lang)} themeColors={themeColors}>
      {['auto', 'expanded', 'collapsed'].map(value => (
        <SettingsRow key={value} label={t(`settings.layer.sidebar_${value}`, lang)} themeColors={themeColors}
          accessibilityRole="radio" accessibilityState={{ checked: sidebarPreference === value }} aria-checked={sidebarPreference === value}
          showCaret={false} onPress={() => setSidebarPreference(value)}
          rightContent={sidebarPreference === value ? <Check size={20} color={themeColors.accentTextColor} weight="bold" /> : null} />
      ))}
    </SettingsGroup>
  );
}

function BottomBarPreferences() {
  const navigation = useNavigation();
  const { global, lang } = useScheduleData();
  const { setGlobalDraft } = useScheduleActions();
  const [mode, accent] = global?.theme || ['light', 'blue'];
  const themeColors = themes.getColors(mode, accent);
  const availableNavigationStyles = getAvailableNavigationStyleKeys();
  const selectedStyle = resolveNavigationStyle(global?.navigationStyle);
  const showLabels = global?.navigationLabels ?? true;
  const animationsEnabled = global?.navigationAnimations ?? true;
  const blurDisabled = global?.blur === false;
  const liquidGlassDisabled = blurDisabled || global?.liquidGlass === false;
  const showLiquidGlassBlurNotice = (
    availableNavigationStyles.includes(LIQUID_GLASS_NAVIGATION_STYLE) && liquidGlassDisabled
  );
  const noticeKey = blurDisabled
    ? 'settings.navigation_screen.blur_disabled_notice'
    : 'settings.navigation_screen.liquid_glass_disabled_notice';

  const updatePreference = (patch, haptic = "selection") => {
    triggerHaptic(haptic);
    setGlobalDraft((previous) => ({ ...previous, ...patch }));
  };

  const openThemeSettings = () => {
    triggerHaptic("selection");
    navigation.navigate('Theme');
  };

  return (
    <SettingsScreenLayout>
      <View style={styles.container}>
        <View style={styles.intro}>
          <Text style={[styles.introTitle, { color: themeColors.textColor }]}>
            {t('settings.navigation_screen.title', lang)}
          </Text>
          <Text style={[styles.introText, { color: themeColors.textColor2 }]}>
            {t('settings.navigation_screen.description', lang)}
          </Text>
        </View>

        <SectionLabel themeColors={themeColors} style={styles.sectionTitle}>
          {t('settings.navigation_screen.style_title', lang)}
        </SectionLabel>

        <View style={styles.cards}>
          {availableNavigationStyles.map((variant) => {
            const selected = selectedStyle === variant;
            return (
              <TouchableOpacity
                key={variant}
                testID={`navigation-style-${variant}`}
                accessibilityRole="radio"
                accessibilityState={{ checked: selected }} aria-checked={selected}
                accessibilityLabel={t(`settings.navigation_screen.styles.${variant}.title`, lang)}
                activeOpacity={variant === LIQUID_GLASS_NAVIGATION_STYLE ? 1 : 0.78}
                onPress={() => updatePreference({ navigationStyle: variant }, selected ? "selection" : "success")}
                style={[
                  styles.card,
                  { backgroundColor: themeColors.backgroundColor2, borderColor: themeColors.borderColor },
                  selected && { borderColor: themeColors.accentColor, borderWidth: 2 },
                ]}
              >
                <View style={styles.cardHeader}>
                  <View style={styles.cardText}>
                    <Text style={[styles.cardTitle, { color: themeColors.textColor }]}>
                      {t(`settings.navigation_screen.styles.${variant}.title`, lang)}
                    </Text>
                    <Text style={[styles.cardDescription, { color: themeColors.textColor2 }]}>
                      {t(`settings.navigation_screen.styles.${variant}.desc`, lang)}
                    </Text>
                  </View>
                  <View
                    style={[
                      styles.radioCircle,
                      selected
                        ? { backgroundColor: themeColors.accentColor, borderColor: themeColors.accentColor }
                        : { borderColor: themeColors.borderColor },
                    ]}
                  >
                    {selected && <Check size={13} color={themeColors.textOnAccent} weight="bold" />}
                  </View>
                </View>

                <NavigationPreview
                  variant={variant}
                  showLabels={showLabels}
                  themeColors={themeColors}
                  mode={mode}
                  lang={lang}
                />
              </TouchableOpacity>
            );
          })}
        </View>

        {showLiquidGlassBlurNotice && (
          <View
            testID="liquid-glass-blur-notice"
            style={[
              styles.blurNoticeCard,
              {
                backgroundColor: hexToRgba(themeColors.accentColor, mode === 'dark' || mode === 'oled' ? 0.14 : 0.09),
                borderColor: hexToRgba(themeColors.accentColor, mode === 'dark' || mode === 'oled' ? 0.34 : 0.24),
              },
            ]}
          >
            <View style={styles.blurNoticeHeader}>
              <WarningCircle size={18} color={themeColors.accentTextColor} weight="bold" style={styles.blurNoticeIcon} />
              <Text style={[styles.blurNoticeText, { color: themeColors.textColor }]}>
                {t(noticeKey, lang)}
              </Text>
            </View>
            <Pressable
              testID="liquid-glass-open-theme"
              accessibilityRole="button"
              accessibilityLabel={t('settings.navigation_screen.open_theme_settings', lang)}
              onPress={openThemeSettings}
              style={({ pressed }) => [
                styles.blurNoticeLink,
                {
                  backgroundColor: hexToRgba(themeColors.accentColor, mode === 'dark' || mode === 'oled' ? 0.22 : 0.14),
                  opacity: pressed ? 0.72 : 1,
                },
              ]}
            >
              <Text style={[styles.blurNoticeLinkText, { color: themeColors.accentTextColor }]}>
                {t('settings.navigation_screen.open_theme_settings', lang)}
              </Text>
              <CaretRight size={15} color={themeColors.accentTextColor} weight="bold" />
            </Pressable>
          </View>
        )}

        <SectionLabel themeColors={themeColors} style={[styles.sectionTitle, styles.behaviorTitle]}>
          {t('settings.navigation_screen.behavior_title', lang)}
        </SectionLabel>

        <View style={[styles.options, { backgroundColor: themeColors.backgroundColor2 }]}>
          <View style={styles.optionRow}>
            <View style={styles.optionText}>
              <Text style={[styles.optionLabel, { color: themeColors.textColor }]}>
                {t('settings.navigation_screen.labels_title', lang)}
              </Text>
              <Text style={[styles.optionDescription, { color: themeColors.textColor2 }]}>
                {t('settings.navigation_screen.labels_desc', lang)}
              </Text>
            </View>
            <AppSwitch
              testID="navigation-labels-switch"
              accessibilityLabel={t('settings.navigation_screen.labels_title', lang)}
              value={showLabels}
              onValueChange={(value) => updatePreference({ navigationLabels: value }, value ? "toggleOn" : "toggleOff")}
              themeColors={themeColors}
            />
          </View>

          <View style={[styles.separator, { backgroundColor: themeColors.borderColor }]} />

          <View style={styles.optionRow}>
            <View style={styles.optionText}>
              <Text style={[styles.optionLabel, { color: themeColors.textColor }]}>
                {t('settings.navigation_screen.animations_title', lang)}
              </Text>
              <Text style={[styles.optionDescription, { color: themeColors.textColor2 }]}>
                {t('settings.navigation_screen.animations_desc', lang)}
              </Text>
            </View>
            <AppSwitch
              testID="navigation-animations-switch"
              accessibilityLabel={t('settings.navigation_screen.animations_title', lang)}
              value={animationsEnabled}
              onValueChange={(value) => updatePreference({ navigationAnimations: value }, value ? "toggleOn" : "toggleOff")}
              themeColors={themeColors}
            />
          </View>
        </View>

        <Text style={[styles.note, { color: themeColors.textColor2 }]}>
          {t('settings.navigation_screen.sync_note', lang)}
        </Text>
      </View>
    </SettingsScreenLayout>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 16,
    paddingBottom: 16,
  },
  intro: {
    paddingHorizontal: 4,
    marginBottom: 18,
  },
  introTitle: {
    fontSize: 24,
    fontWeight: '800',
    letterSpacing: 0,
    marginBottom: 6,
  },
  introText: {
    fontSize: 14,
    lineHeight: 20,
  },
  sectionTitle: {
    marginBottom: 8,
    marginLeft: 4,
  },
  cards: {
    gap: 12,
  },
  card: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 18,
    ...(Platform.OS === 'ios' ? { borderCurve: 'continuous' } : null),
    padding: 13,
    ...Platform.select({
      web: { boxShadow: '0 4px 12px rgba(0,0,0,0.05)' },
      default: {
        shadowColor: '#000',
        shadowOpacity: 0.06,
        shadowRadius: 8,
        shadowOffset: { width: 0, height: 3 },
      },
    }),
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    marginBottom: 10,
  },
  cardText: {
    flex: 1,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '700',
    marginBottom: 2,
  },
  cardDescription: {
    fontSize: 12.5,
    lineHeight: 17,
  },
  radioCircle: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  previewCanvas: {
    height: 104,
    borderRadius: 14,
    ...(Platform.OS === 'ios' ? { borderCurve: 'continuous' } : null),
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    position: 'relative',
  },
  previewContent: {
    paddingHorizontal: 10,
    paddingTop: 10,
    gap: 8,
  },
  previewHeroCard: {
    width: '100%',
    height: 36,
    borderRadius: 10,
    ...(Platform.OS === 'ios' ? { borderCurve: 'continuous' } : null),
    paddingHorizontal: 10,
    justifyContent: 'center',
    gap: 5,
  },
  previewUnderCard: {
    width: '100%',
    height: 44,
    borderRadius: 10,
    ...(Platform.OS === 'ios' ? { borderCurve: 'continuous' } : null),
    paddingHorizontal: 10,
    paddingTop: 9,
    gap: 5,
    opacity: 0.88,
  },
  previewCardLine: {
    height: 4.5,
    borderRadius: 3,
  },
  previewBarShadow: {
    position: 'absolute',
  },
  previewFloatingShadow: {
    ...Platform.select({
      web: { boxShadow: '0 8px 20px rgba(0,0,0,0.16)' },
      default: {
        shadowColor: '#000',
        shadowOpacity: 0.16,
        shadowRadius: 10,
        shadowOffset: { width: 0, height: 5 },
        elevation: 8,
      },
    }),
  },
  previewLiquidShadow: {
    ...Platform.select({
      web: { boxShadow: '0 10px 24px rgba(0,0,0,0.22)' },
      default: {
        shadowColor: '#000',
        shadowOpacity: 0.24,
        shadowRadius: 14,
        shadowOffset: { width: 0, height: 6 },
      },
    }),
  },
  previewBar: {
    flex: 1,
    flexDirection: 'row',
    overflow: 'hidden',
    paddingHorizontal: 6,
  },
  previewLiquidBar: {
    overflow: 'visible',
    paddingHorizontal: 5,
  },
  previewAttachedBar: {
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  previewFloatingBar: {
    borderWidth: StyleSheet.hairlineWidth,
  },
  previewItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  previewItemStack: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    zIndex: 1,
  },
  classicTopIndicator: {
    position: 'absolute',
    top: 0,
    width: 24,
    height: 2.5,
    borderRadius: 2,
  },
  floatingActivePill: {
    position: 'absolute',
    width: '84%',
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
  },
  liquidGlassActiveLens: {
    position: 'absolute',
    width: '92%',
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  dotIndicator: {
    width: 4.5,
    height: 4.5,
    borderRadius: 2.5,
    marginTop: 1,
  },
  previewBadgeAnchor: {
    position: 'relative',
  },
  previewMiniBadge: {
    position: 'absolute',
    top: -4,
    right: -7,
    minWidth: 12,
    height: 12,
    borderRadius: 6,
    paddingHorizontal: 3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewMiniBadgeText: {
    fontSize: 7.5,
    fontWeight: '800',
  },
  previewLabel: {
    fontSize: 8.5,
    fontWeight: '700',
    letterSpacing: 0,
    maxWidth: 85,
  },
  behaviorTitle: {
    marginTop: 20,
  },
  blurNoticeCard: {
    marginTop: 12,
    borderRadius: 16,
    ...(Platform.OS === 'ios' ? { borderCurve: 'continuous' } : null),
    borderWidth: StyleSheet.hairlineWidth,
    padding: 13,
    gap: 10,
  },
  blurNoticeHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  blurNoticeIcon: {
    marginTop: 1,
    flexShrink: 0,
  },
  blurNoticeText: {
    flex: 1,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '500',
  },
  blurNoticeLink: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
  },
  blurNoticeLinkText: {
    fontSize: 13,
    fontWeight: '700',
  },
  options: {
    borderRadius: 16,
    ...(Platform.OS === 'ios' ? { borderCurve: 'continuous' } : null),
    overflow: 'hidden',
  },
  optionRow: {
    minHeight: 74,
    paddingHorizontal: 16,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  optionText: {
    flex: 1,
  },
  optionLabel: {
    fontSize: 16,
    fontWeight: '600',
    marginBottom: 3,
  },
  optionDescription: {
    fontSize: 12.5,
    lineHeight: 17,
  },
  separator: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 16,
  },
  note: {
    fontSize: 12,
    lineHeight: 17,
    textAlign: 'center',
    marginTop: 14,
    paddingHorizontal: 16,
  },
});
