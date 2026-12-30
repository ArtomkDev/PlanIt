import React, { useRef, useState, useEffect } from 'react';
import { View, Text, StyleSheet, Animated, Platform } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useScheduleData, useScheduleLayout } from '../../context/ScheduleProvider';
import SettingsHeader from '../../components/ui/SettingsHeader';
import EdgeGradientScrim from '../../components/ui/EdgeGradientScrim';
import useScrollEdgeBlur from '../../hooks/useScrollEdgeBlur';
import useSettingsScreenEnter from '../../hooks/useSettingsScreenEnter';
import { t } from '../../utils/i18n';
import { APP_NAME, APP_VERSION_LABEL, PLATFORM_NAME } from '../../utils/appInfo';
import BlymLoader from '../../components/ui/BlymLoader';
import SettingsGroup from '../../components/ui/SettingsKit/SettingsGroup';
import SettingsRow from '../../components/ui/SettingsKit/SettingsRow';
import { getSettingsHeaderHeight, getTabBarHeight, READING_MAX_WIDTH } from '../../config/layoutMetrics';
import { useSettingsPresentation } from '../../layouts/SettingsPresentationContext';
import { usesFloatingBottomNavigation } from '../../navigation/navigationMetrics';
import { StudyBackgroundContext } from '../../context/StudyBackgroundContext';
import useSettingsSections from './useSettingsSections';

export default function Settings(props) {
  const { embedded } = useSettingsPresentation();
  const { schedule } = useScheduleData();
  if (!embedded) return <CompactSettings {...props} />;
  const CurrentSchedule = schedule?.id
    ? require('./components/ScheduleEditorScreen').default
    : require('./components/ScheduleSwitcher').default;
  return (
    <View style={styles.overviewContent}>
      <CurrentSchedule key={schedule?.id} />
    </View>
  );
}

function CompactSettings({ guest, onExitGuest }) {
  const navigation = useNavigation();
  const { global: globalSettings } = useScheduleData();
  const { sections, isLoggingOut, themeColors, lang } = useSettingsSections({ guest, onExitGuest });
  const { tabBarHeight } = useScheduleLayout();
  const insets = useSafeAreaInsets();
  const headerHeight = getSettingsHeaderHeight(insets.top);
  const safeTabBarHeight = getTabBarHeight(tabBarHeight, insets.bottom);
  const bottomGap = 32;
  const bottomPadding = safeTabBarHeight + bottomGap;

  const scrollY = useRef(new Animated.Value(0)).current;
  const edges = useScrollEdgeBlur({ scrollY, bottomGap, enabled: globalSettings?.blur !== false });
  const enterStyle = useSettingsScreenEnter();

  const infoString = [APP_NAME, APP_VERSION_LABEL, PLATFORM_NAME].filter(Boolean).join(' • ');
  const hasBackground = React.useContext(StudyBackgroundContext);

  const [activeSectionIndex, setActiveSectionIndex] = useState(0);
  const sectionPositions = useRef([]);
  const sectionCount = sections.length + (__DEV__ ? 1 : 0);

  useEffect(() => {
    const listenerId = scrollY.addListener(({ value }) => {
      const checkPoint = value + headerHeight + 20;
      let newActiveIndex = 0;
      for (let i = 0; i < sectionCount; i++) {
        const sectionY = sectionPositions.current[i];
        if (typeof sectionY === 'number' && checkPoint >= sectionY) {
          newActiveIndex = i;
        } else {
          break;
        }
      }
      setActiveSectionIndex(prev => (prev !== newActiveIndex ? newActiveIndex : prev));
    });
    return () => scrollY.removeListener(listenerId);
  }, [headerHeight, sectionCount]);

  return (
    <View style={{ flex: 1, backgroundColor: hasBackground ? undefined : themeColors.backgroundColor, paddingLeft: insets.left, paddingRight: insets.right }}>
      <Animated.View style={[{ flex: 1 }, enterStyle]}>
      {isLoggingOut && (
        <View style={[StyleSheet.absoluteFill, styles.loadingOverlay]}>
          <BlymLoader />
          <Text style={styles.loadingText}>
            {t('settings.alerts.cloud_saving_warning', lang)}
          </Text>
        </View>
      )}

      {Platform.OS !== 'ios' && (
        <SettingsHeader
          title={t('common.settings', lang)}
          subTitle={sections[activeSectionIndex]?.title || ""}
          subTitleIndex={activeSectionIndex}
          scrollY={scrollY}
          showBackButton={false}
        />
      )}

      <Animated.ScrollView
        {...edges?.scrollProps}
        style={[{ flex: 1 }, Platform.OS === 'web' && {
          '--planit-scrollbar-top': `${headerHeight}px`,
          '--planit-scrollbar-bottom': `${safeTabBarHeight}px`,
        }]}
        contentContainerStyle={[
          styles.scrollContent,
          {
            paddingTop: headerHeight + 20,
            paddingBottom: bottomPadding
          }
        ]}
        onScroll={Animated.event(
          [{ nativeEvent: { contentOffset: { y: scrollY } } }],
          { useNativeDriver: Platform.OS !== 'web' }
        )}
        scrollEventThrottle={16}
      >
        {sections.map((section, sectionIndex) => (
          <View
            key={`section-${sectionIndex}`}
            onLayout={(event) => {
              const layout = event.nativeEvent.layout;
              sectionPositions.current[sectionIndex] = layout.y;
            }}
          >
            <SettingsGroup
              title={section.title}
              themeColors={themeColors}
            >
              {section.data.map((item, itemIndex) => (
                <SettingsRow
                  key={`item-${sectionIndex}-${itemIndex}`}
                  icon={item.icon}
                  iconColor={item.iconColor}
                  iconBgColor={item.iconBgColor}
                  label={item.label}
                  desc={item.desc}
                  value={item.meta}
                  valuePosition={item.valuePosition}
                  rightContent={item.rightContent}
                  rightContentPointerEvents={item.rightContentPointerEvents}
                  showCaret={item.showCaret}
                  skipHaptic={item.skipHaptic}
                  accessibilityLabel={item.accessibilityLabel}
                  accessibilityRole={item.accessibilityRole}
                  accessibilityState={item.accessibilityState}
                  danger={item.danger}
                  themeColors={themeColors}
                  onPress={() => item.action ? item.action() : navigation.navigate(item.screen, item.params)}
                />
              ))}
            </SettingsGroup>
          </View>
        ))}

        {__DEV__ && (
          <View onLayout={event => {
            // The last group can stop just below the header at the end of the scroll.
            sectionPositions.current[sections.length] = event.nativeEvent.layout.y - headerHeight;
          }}>
            {React.createElement(require('../../components/development/DevScreenshotToggles').default, { themeColors })}
          </View>
        )}

        <View style={styles.appInfoFooter}>
          <Text style={[styles.appInfoText, { color: themeColors.textColor2 }]}>
            {infoString}
          </Text>
        </View>

      </Animated.ScrollView>

      {Platform.OS === 'ios' && (
        <SettingsHeader
          title={t('common.settings', lang)}
          subTitle={sections[activeSectionIndex]?.title || ""}
          subTitleIndex={activeSectionIndex}
          scrollY={scrollY}
          showBackButton={false}
        />
      )}

      {Platform.OS === 'ios' && usesFloatingBottomNavigation(globalSettings?.navigationStyle) && (
        <EdgeGradientScrim
          edge="bottom"
          color={themeColors.backgroundColor}
          height={safeTabBarHeight + 18}
          intensity="subtle"
          blurOpacity={edges?.bottom}
          navigation={{ settings: globalSettings, bottomInset: insets.bottom }}
        />
      )}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  overviewContent: { flex: 1 },
  hiddenOverview: { display: 'none' },
  loadingOverlay: {
    backgroundColor: 'rgba(0,0,0,0.7)',
    justifyContent: 'center',
    alignItems: 'center',
    zIndex: 9999
  },
  loadingText: {
    color: '#fff',
    marginTop: 16,
    fontSize: 16,
    fontWeight: '600'
  },
  scrollContent: {
    width: '100%',
    maxWidth: READING_MAX_WIDTH,
    alignSelf: 'center',
    paddingHorizontal: 16,
  },
  appInfoFooter: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingTop: 10,
    paddingBottom: 10,
  },
  appInfoText: {
    fontSize: 13,
    fontWeight: '500',
    letterSpacing: 0,
    opacity: 0.7,
  }
});
