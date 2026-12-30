import React, { useState, useEffect, useRef } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Animated, Platform } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useNavigation } from '@react-navigation/native';
import { CaretLeft } from 'phosphor-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import AppBlur from './AppBlur';
import AppButton from './AppButton';
import AppGlass from './AppGlass';
import GlassHeaderLayout from './GlassHeaderLayout';
import AppToolbar from './AppToolbar';
import EdgeGradientScrim, { HEADER_FADE_EXTENT } from './EdgeGradientScrim';
import useAppTheme from '../../hooks/useAppTheme';
import { useScheduleData } from '../../context/ScheduleProvider';
import { colorWithAlpha } from '../../utils/gradientColors';
import { triggerHaptic } from '../../utils/haptics';
import { t } from '../../utils/i18n';
import useReducedMotionPreference from '../../hooks/useReducedMotionPreference';
import { getSettingsHeaderHeight, READING_MAX_WIDTH, SETTINGS_HEADER_BODY_HEIGHT } from '../../config/layoutMetrics';

export default function SettingsHeader({
  title, cover, subTitle, subTitleIndex, scrollY, showBackButton = true, rightButton, embedded = false, parentTitle, onBack, contentMaxWidth, headerInset,
}) {
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { lang, global: globalSettings } = useScheduleData();
  const reduceMotion = useReducedMotionPreference();
  
  const { colors: themeColors, mode } = useAppTheme();
  const isIos = Platform.OS === 'ios';
  const useIosEdgeHeader = isIos && (globalSettings?.blur ?? true);
  const backScale = useRef(new Animated.Value(1)).current;

  const CONTENT_HEIGHT = SETTINGS_HEADER_BODY_HEIGHT;
  const HEADER_HEIGHT = getSettingsHeaderHeight(insets.top);

  const bgOpacity = scrollY ? scrollY.interpolate({
    inputRange: cover ? [0, HEADER_HEIGHT / 2, HEADER_HEIGHT] : [0, isIos ? 14 : 25],
    outputRange: cover ? [0, 0.75, 1] : [0, 1],
    extrapolate: 'clamp',
  }) : 0;

  const subTitleScrollOpacity = scrollY ? scrollY.interpolate({
    inputRange: [30, 60],
    outputRange: [0, 1],
    extrapolate: 'clamp',
  }) : 0;

  const subTitleScrollTranslateY = scrollY ? scrollY.interpolate({
    inputRange: [30, 60],
    outputRange: [10, 0],
    extrapolate: 'clamp',
  }) : 0;

  const [displayedSubTitle, setDisplayedSubTitle] = useState(subTitle || "");
  const displayedSubTitleRef = useRef(subTitle || "");
  const prevIndexRef = useRef(subTitleIndex);
  
  const textFade = useRef(new Animated.Value(1)).current;
  const textTranslate = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!subTitle || subTitle === displayedSubTitleRef.current) return undefined;

    if (reduceMotion) {
      textFade.stopAnimation();
      textTranslate.stopAnimation();
      textFade.setValue(1);
      textTranslate.setValue(0);
      displayedSubTitleRef.current = subTitle || "";
      setDisplayedSubTitle(subTitle || "");
      prevIndexRef.current = subTitleIndex;
      return undefined;
    }

    let cancelled = false;
    let enterAnim = null;
    const isScrollingDown = subTitleIndex > prevIndexRef.current;
    const exitTo = isScrollingDown ? -15 : 15;
    const enterFrom = isScrollingDown ? 15 : -15;

    textFade.stopAnimation();
    textTranslate.stopAnimation();

    const exitAnim = Animated.parallel([
      Animated.timing(textFade, { toValue: 0, duration: 100, useNativeDriver: Platform.OS !== 'web' }),
      Animated.timing(textTranslate, { toValue: exitTo, duration: 100, useNativeDriver: Platform.OS !== 'web' }),
    ]);

    exitAnim.start(({ finished }) => {
      if (cancelled || !finished) return;
      displayedSubTitleRef.current = subTitle || "";
      setDisplayedSubTitle(subTitle || "");
      textTranslate.setValue(enterFrom);
      enterAnim = Animated.parallel([
        Animated.timing(textFade, { toValue: 1, duration: 150, useNativeDriver: Platform.OS !== 'web' }),
        Animated.timing(textTranslate, { toValue: 0, duration: 150, useNativeDriver: Platform.OS !== 'web' }),
      ]);
      enterAnim.start();
    });

    prevIndexRef.current = subTitleIndex;
    return () => {
      cancelled = true;
      exitAnim.stop();
      enterAnim?.stop();
    };
  }, [reduceMotion, subTitle, subTitleIndex, textFade, textTranslate]);

  const combinedOpacity = Animated.multiply(subTitleScrollOpacity, textFade);
  const combinedTranslateY = reduceMotion ? 0 : Animated.add(subTitleScrollTranslateY, textTranslate);

  const canGoBack = navigation.canGoBack();
  const shouldShowBack = canGoBack && showBackButton;
  const [leftWidth, setLeftWidth] = useState(0);
  const [rightWidth, setRightWidth] = useState(0);

  useEffect(() => {
    if (!shouldShowBack) setLeftWidth(0);
  }, [shouldShowBack]);

  useEffect(() => {
    if (!rightButton) setRightWidth(0);
  }, [rightButton]);

  const effectiveLeftWidth = shouldShowBack ? Math.max(leftWidth, 44) : 0;
  const effectiveRightWidth = rightButton ? Math.max(rightWidth, 44) : 0;
  // Centres the title in the bar. A title too long for that takes the free space beside the narrower control.
  const titleOffset = effectiveRightWidth - effectiveLeftWidth;

  const animateBackPress = (pressed) => {
    if (!isIos || reduceMotion) {
      backScale.setValue(1);
      return;
    }
    Animated.spring(backScale, {
      toValue: pressed ? 0.97 : 1,
      speed: 32,
      bounciness: 3,
      useNativeDriver: true,
    }).start();
  };

  const handleGoBack = () => {
    triggerHaptic("navigateBack");
    if (onBack) onBack();
    else navigation.goBack();
  };

  if (embedded) {
    return (
      <View style={[styles.embedded, { borderColor: themeColors.borderColor, backgroundColor: themeColors.backgroundColor }]}>
        {/* The line under the bar spans the page; the bar itself keeps the title and the actions over the page's own column. */}
        <AppToolbar
          themeColors={themeColors}
          title={title}
          left={parentTitle && shouldShowBack ? (
            <AppButton variant="ghost" icon={CaretLeft} themeColors={themeColors} label={parentTitle}
              accessibilityLabel={t('common.back', lang)} onPress={handleGoBack} style={styles.embeddedBack} />
          ) : undefined}
          right={rightButton}
          style={[styles.embeddedBar, contentMaxWidth && { maxWidth: contentMaxWidth },
            headerInset != null && { paddingHorizontal: headerInset }]}
        />
      </View>
    );
  }

  const backdrop = (
    <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { opacity: bgOpacity },
      cover && { bottom: -HEADER_FADE_EXTENT }]}>
      {useIosEdgeHeader ? (
        <EdgeGradientScrim
          edge="top"
          color={cover?.backgroundColor ?? themeColors.backgroundColor}
          height={HEADER_HEIGHT + HEADER_FADE_EXTENT}
          intensity="header"
          headerTop={insets.top}
          blurOpacity={1}
        />
      ) : !cover && (
        <>
          <AppBlur
            style={StyleSheet.absoluteFill}
            material="header"
            intensity={80}
          />
          <View style={[styles.border, { backgroundColor: themeColors.textColor, opacity: 0.1 }]} />
        </>
      )}
      {cover && <LinearGradient
        colors={[cover.backgroundColor, colorWithAlpha(cover.backgroundColor, 0.94),
          colorWithAlpha(cover.backgroundColor, 0.78), colorWithAlpha(cover.backgroundColor, 0.24),
          colorWithAlpha(cover.backgroundColor, 0)]}
        locations={[0, 0.32, 0.55, 0.8, 1]}
        style={StyleSheet.absoluteFill}
      />}
    </Animated.View>
  );

  return (
    <GlassHeaderLayout
      style={[styles.container, { height: HEADER_HEIGHT, paddingTop: insets.top }]}
      enabled={useIosEdgeHeader && globalSettings?.liquidGlass !== false}
      backdrop={backdrop}
    >
      <View style={[styles.content, { height: CONTENT_HEIGHT }]}>
        
        <View
          style={styles.leftContainer}
          onLayout={(event) => {
            const measured = Math.ceil(event.nativeEvent.layout.width);
            if (Math.abs(measured - leftWidth) > 1) setLeftWidth(measured);
          }}
        >
          {shouldShowBack && (
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel={t("common.back", lang)}
              activeOpacity={isIos ? 1 : 0.7}
              onPressIn={isIos ? () => animateBackPress(true) : undefined}
              onPressOut={isIos ? () => animateBackPress(false) : undefined}
              onPress={handleGoBack}
              style={styles.backButton}
            >
              {isIos ? (
                <Animated.View style={{ transform: [{ scale: backScale }] }}>
                  <AppGlass
                    variant="control"
                    interactive
                    borderRadius={20}
                    themeColors={themeColors}
                    mode={cover ? 'dark' : mode}
                    solidColor={cover?.backgroundColor}
                    style={styles.iosBackCapsule}
                  >
                    <CaretLeft size={20} color={cover ? '#FFFFFF' : themeColors.accentTextColor} weight="bold" />
                  </AppGlass>
                </Animated.View>
              ) : (
                <CaretLeft size={28} color={cover ? '#FFFFFF' : themeColors.accentColor} weight="bold" />
              )}
            </TouchableOpacity>
          )}
        </View>

        <View
          pointerEvents="none"
          style={[
            styles.titleContainer,
            { left: effectiveLeftWidth + 12, right: effectiveRightWidth + 12 },
          ]}
        >
          <View style={[styles.titleSpacer, { width: Math.max(0, titleOffset) }]} />
          <View style={styles.titles}>
            {cover?.title ?? <Text accessibilityRole="header" adjustsFontSizeToFit={isIos} minimumFontScale={0.8}
              style={[styles.mainTitle, { color: themeColors.textColor, marginBottom: subTitle ? 2 : 0 }]} numberOfLines={1}>
              {title}
            </Text>}

            {!!subTitle && (
              <Animated.Text
                style={[
                  styles.subTitle,
                  {
                    color: themeColors.accentTextColor,
                    opacity: combinedOpacity,
                    transform: [{ translateY: combinedTranslateY }]
                  }
                ]}
                numberOfLines={1}
              >
                {displayedSubTitle}
              </Animated.Text>
            )}
          </View>
          <View style={[styles.titleSpacer, { width: Math.max(0, -titleOffset) }]} />
        </View>

        <View
          style={styles.rightContainer}
          onLayout={(event) => {
            const measured = Math.ceil(event.nativeEvent.layout.width);
            if (Math.abs(measured - rightWidth) > 1) setRightWidth(measured);
          }}
        >
          {rightButton}
        </View>
        
      </View>
    </GlassHeaderLayout>
  );
}

const styles = StyleSheet.create({
  embedded: { borderBottomWidth: StyleSheet.hairlineWidth },
  embeddedBar: { width: '100%', alignSelf: 'center', borderBottomWidth: 0 },
  embeddedBack: { maxWidth: 280 },
  container: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 100,
    justifyContent: 'flex-start',
  },
  content: {
    width: '100%',
    maxWidth: READING_MAX_WIDTH,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 8,
  },
  leftContainer: { 
    flexShrink: 0,
    height: '100%',
    justifyContent: 'center',
    zIndex: 2 
  },
  rightContainer: { 
    flexShrink: 0,
    height: '100%',
    justifyContent: 'center',
    zIndex: 2 
  },
  titleContainer: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    paddingHorizontal: 4,
    alignItems: 'center',
    flexDirection: 'row',
  },
  // The titles never shrink next to a spacer: even a fraction of a pixel would cut the last letters.
  titleSpacer: { flexShrink: 1 },
  titles: { flexGrow: 1, flexShrink: 0, maxWidth: '100%', alignItems: 'center' },
  mainTitle: {
    fontSize: 17,
    fontWeight: '600',
    textAlign: 'center',
  },
  subTitle: {
    fontSize: 13,
    fontWeight: '600',
    textAlign: 'center',
  },
  backButton: {
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    padding: Platform.OS === 'ios' ? 2 : 8,
  },
  iosBackCapsule: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    paddingRight: 1,
  },
  border: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    height: Platform.OS === 'ios' ? StyleSheet.hairlineWidth : 1,
  }
});
