import React, { useState, useEffect, useRef } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Animated, Platform } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { CaretLeft } from 'phosphor-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import AppBlur from './AppBlur';
import AppButton from './AppButton';
import AppToolbar from './AppToolbar';
import themes from '../../config/themes';
import { useScheduleData } from '../../context/ScheduleProvider';
import { triggerHaptic } from '../../utils/haptics';
import { t } from '../../utils/i18n';
import useReducedMotionPreference from '../../hooks/useReducedMotionPreference';
import { getSettingsHeaderHeight, READING_MAX_WIDTH, SETTINGS_HEADER_BODY_HEIGHT } from '../../config/layoutMetrics';

export default function SettingsHeader({
  title, subTitle, subTitleIndex, scrollY, showBackButton = true, rightButton, embedded = false, parentTitle, onBack, contentMaxWidth,
}) {
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { global, lang } = useScheduleData();
  const reduceMotion = useReducedMotionPreference();
  
  const [mode, accent] = global?.theme || ['light', 'blue'];
  const themeColors = themes.getColors(mode, accent);

  const CONTENT_HEIGHT = SETTINGS_HEADER_BODY_HEIGHT;
  const HEADER_HEIGHT = getSettingsHeaderHeight(insets.top);
  const [rightActionWidth, setRightActionWidth] = useState(44);

  const bgOpacity = scrollY ? scrollY.interpolate({
    inputRange: [0, 25],
    outputRange: [0, 1],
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
  const prevIndexRef = useRef(subTitleIndex);
  
  const textFade = useRef(new Animated.Value(1)).current;
  const textTranslate = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (subTitle && subTitle !== displayedSubTitle) {
      if (reduceMotion) {
        textFade.stopAnimation();
        textTranslate.stopAnimation();
        textFade.setValue(1);
        textTranslate.setValue(0);
        setDisplayedSubTitle(subTitle || "");
        prevIndexRef.current = subTitleIndex;
        return;
      }

      const isScrollingDown = subTitleIndex > prevIndexRef.current;
      const exitTo = isScrollingDown ? -15 : 15;
      const enterFrom = isScrollingDown ? 15 : -15;

      textFade.stopAnimation();
      textTranslate.stopAnimation();

      Animated.parallel([
        Animated.timing(textFade, { toValue: 0, duration: 100, useNativeDriver: Platform.OS !== 'web' }),
        Animated.timing(textTranslate, { toValue: exitTo, duration: 100, useNativeDriver: Platform.OS !== 'web' }),
      ]).start(({ finished }) => {
        if (!finished) return;
        setDisplayedSubTitle(subTitle || "");
        textTranslate.setValue(enterFrom); 
        Animated.parallel([
          Animated.timing(textFade, { toValue: 1, duration: 150, useNativeDriver: Platform.OS !== 'web' }),
          Animated.timing(textTranslate, { toValue: 0, duration: 150, useNativeDriver: Platform.OS !== 'web' }),
        ]).start();
      });

      prevIndexRef.current = subTitleIndex;
    }
  }, [displayedSubTitle, reduceMotion, subTitle, subTitleIndex, textFade, textTranslate]);

  const combinedOpacity = Animated.multiply(subTitleScrollOpacity, textFade);
  const combinedTranslateY = Animated.add(subTitleScrollTranslateY, textTranslate);

  const canGoBack = navigation.canGoBack();
  const shouldShowBack = canGoBack && showBackButton;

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
          style={[styles.embeddedBar, contentMaxWidth && { maxWidth: contentMaxWidth }]}
        />
      </View>
    );
  }

  return (
    <View style={[styles.container, { height: HEADER_HEIGHT, paddingTop: insets.top }]}>
      
      <Animated.View style={[StyleSheet.absoluteFill, { opacity: bgOpacity }]}>
        <AppBlur style={StyleSheet.absoluteFill} />
        <View style={[styles.border, { backgroundColor: themeColors.textColor, opacity: 0.1 }]} />
      </Animated.View>

      <View style={[styles.content, { height: CONTENT_HEIGHT }]}>
        
        <View style={styles.leftContainer}>
          {shouldShowBack && (
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel={t("common.back", lang)}
              onPress={handleGoBack}
              style={styles.backButton}
            >
              <CaretLeft size={28} color={themeColors.accentColor} weight="bold" />
            </TouchableOpacity>
          )}
        </View>

        <View style={[styles.titleContainer, { paddingHorizontal: Math.max(60, rightActionWidth + 16) }, !subTitle && { paddingBottom: 0, paddingTop: 0 }]}>
          <Text accessibilityRole="header" style={[styles.mainTitle, { color: themeColors.textColor, marginBottom: subTitle ? 2 : 0 }]} numberOfLines={1}>
            {title}
          </Text>

          {!!subTitle && (
            <Animated.Text 
              style={[
                styles.subTitle,
                { 
                  color: themeColors.accentColor,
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

        <View style={styles.rightContainer} onLayout={event => setRightActionWidth(event.nativeEvent.layout.width)}>
          {rightButton}
        </View>
        
      </View>
    </View>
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
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  leftContainer: { 
    position: 'absolute',
    left: 8,
    height: '100%',
    justifyContent: 'center',
    zIndex: 2 
  },
  rightContainer: { 
    position: 'absolute',
    right: 8,
    height: '100%',
    justifyContent: 'center',
    zIndex: 2 
  },
  titleContainer: {
    flex: 1,
    minWidth: 0,
    paddingHorizontal: 60,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'column', 
  },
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
    padding: 8,
  },
  border: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    height: 1,
  }
});
