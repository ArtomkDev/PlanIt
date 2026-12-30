import React, { useEffect, useRef, useState } from 'react';
import { Animated, Dimensions, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BlurTargetView, BlurView } from 'expo-blur';
import { CalendarBlank, CaretDown } from 'phosphor-react-native';
import AppBlur from '../../components/ui/AppBlur';
import AppGlass from '../../components/ui/AppGlass';
import EdgeGradientScrim from '../../components/ui/EdgeGradientScrim';
import GlassHeaderLayout from '../../components/ui/GlassHeaderLayout';
import GradientBackground from '../../components/ui/GradientBackground';
import { BAR_HEIGHT, getAppHeaderTopInset, getSettingsColumnStyle, getTabBarHeight, READING_MAX_WIDTH } from '../../config/layoutMetrics';
import { PRESSED_OPACITY, SPACE, TYPE } from '../../config/uiTokens';
import { useScheduleData, useScheduleLayout } from '../../context/ScheduleProvider';
import { SnowEdge } from '../../context/SnowEdgeContext';
import useAppTheme from '../../hooks/useAppTheme';
import useKeyboardInset from '../../hooks/useKeyboardInset';
import useScrollEdgeBlur from '../../hooks/useScrollEdgeBlur';
import { StudyBackgroundContext } from '../../context/StudyBackgroundContext';
import { getFloatingBarLayout, usesNativeTabBar } from '../../navigation/navigationMetrics';
import { useAccountAccess } from '../Settings/AccountAccessContext';
import TaskAssistant from '../Settings/components/Premium/TaskAssistant';

const HEADER_RADIUS = 22;

function ChatMaterial({ target, colors, colorScheme, borderRadius = HEADER_RADIUS }) {
  if (Platform.OS === 'ios') {
    return <AppGlass pointerEvents="none" style={StyleSheet.absoluteFill} variant="chrome"
      borderRadius={borderRadius} elevated solidColor={colors.backgroundColor2} />;
  }
  if (Platform.OS === 'android' && target) {
    return <BlurView pointerEvents="none" blurTarget={target} blurMethod="dimezisBlurViewSdk31Plus"
      intensity={72} tint={colorScheme} style={[StyleSheet.absoluteFill, styles.rim, { borderRadius, borderColor: colors.borderColor }]}>
      <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.backgroundColor2, opacity: 0.78 }]} />
    </BlurView>;
  }
  return <AppBlur pointerEvents="none" style={[StyleSheet.absoluteFill, styles.rim, { borderRadius, borderColor: colors.borderColor }]}
    overlayColor={colors.backgroundColor2} backgroundColor={colors.backgroundColor2} />;
}

function ChatLayout({ title, scope, scopeSummary, children, composer, menu, meter, welcome, scrollRef, conversation }) {
  const { colors, colorScheme } = useAppTheme();
  const { global } = useScheduleData();
  const insets = useSafeAreaInsets();
  const { tabBarHeight } = useScheduleLayout();
  const [viewport, setViewport] = useState(null);
  const { ref: pageRef, onLayout: onPageLayout, inset: keyboardInset, visible: typing } = useKeyboardInset();
  const [stageHeight, setStageHeight] = useState(() => Dimensions.get('window').height);
  const [headerHeight, setHeaderHeight] = useState(HEADER_RADIUS * 2);
  const [composerHeight, setComposerHeight] = useState(BAR_HEIGHT);
  const target = useRef(null);
  const atEnd = useRef(false);
  const scrollWidth = useRef(0);
  const ios = Platform.OS === 'ios';
  useEffect(() => {
    if (Platform.OS !== 'web') return undefined;
    const visible = window.visualViewport;
    if (!visible) return undefined;
    const resize = () => {
      const keyboardOpen = visible.scale === 1 && window.innerHeight - visible.height > 100;
      setViewport(keyboardOpen ? {
        flexBasis: visible.height, flexGrow: 0, flexShrink: 0, marginTop: visible.offsetTop,
      } : null);
    };
    resize();
    visible.addEventListener('resize', resize);
    visible.addEventListener('scroll', resize);
    return () => {
      visible.removeEventListener('resize', resize);
      visible.removeEventListener('scroll', resize);
    };
  }, []);

  const androidBlur = Platform.OS === 'android' && Platform.Version >= 31 && global?.blur !== false;
  const Backdrop = androidBlur ? BlurTargetView : View;
  const material = { colors, colorScheme, target: androidBlur ? target : null };
  const navigationInset = typing || viewport ? 0 : Math.max(insets.bottom, getTabBarHeight(tabBarHeight, insets.bottom));
  const height = Math.max(0, stageHeight - insets.top - navigationInset);
  const compact = height > 0 && height < 360;
  const hideHeader = height > 0 && height < 190 && !!composer;
  const gap = compact ? SPACE.xs : ios ? SPACE.sm : SPACE.md;
  const headerTop = ios ? getAppHeaderTopInset(insets.top + gap) : insets.top + gap;
  const top = hideHeader ? insets.top : headerTop + headerHeight;
  const headerSpace = top - insets.top;
  const dockGap = typing || viewport ? gap : SPACE.lg;
  // UIKit fades its own tab bar accessory in, so the input belongs to the screen and lines up with the native bar.
  const nativeBar = navigationInset > 0 && usesNativeTabBar(global)
    ? getFloatingBarLayout(0, insets.bottom, true, true) : null;
  const composerBottom = nativeBar ? nativeBar.bottom + nativeBar.height + nativeBar.gap : navigationInset + dockGap;
  const composerInset = nativeBar ? Math.max(SPACE.md, nativeBar.margin) : SPACE.lg;
  const bottom = composer ? composerBottom + composerHeight : navigationInset;
  const Scroll = ios ? Animated.ScrollView : ScrollView;
  const edges = useScrollEdgeBlur({ enabled: global?.blur !== false, topGap: gap, bottomGap: gap });
  // Changing from the tab bar to the sidebar can reset the browser's scroll offset.
  // Register onLayout from mount, including while the conversation is loading.
  const webScroll = Platform.OS === 'web' && {
    scrollEventThrottle: 32,
    onScroll: ({ nativeEvent: { contentOffset, contentSize, layoutMeasurement } }) => {
      if (Math.abs(layoutMeasurement.width - scrollWidth.current) > 1) return;
      atEnd.current = conversation && contentOffset.y + layoutMeasurement.height >= contentSize.height - 1;
    },
    onLayout: ({ nativeEvent: { layout } }) => {
      scrollWidth.current = layout.width;
      if (conversation && atEnd.current) scrollRef.current?.scrollToEnd({ animated: false });
    },
  };
  const composerLimit = height ? Math.max(112, Math.min(height * 0.66, height - headerSpace - gap - dockGap)) : 320;
  const hasBackground = React.useContext(StudyBackgroundContext);
  return <View ref={pageRef} onLayout={onPageLayout}
    style={[styles.page, viewport, { backgroundColor: hasBackground ? undefined : colors.backgroundColor,
    paddingLeft: insets.left, paddingRight: insets.right, paddingBottom: keyboardInset }]}>
    <View style={[styles.page, ios && styles.iosStage]}
      onLayout={event => setStageHeight(event.nativeEvent.layout.height)}>
      <SnowEdge viewport />
      <Backdrop ref={target} style={styles.page}>
        {!ios && !hasBackground && <GradientBackground pointerEvents="none" style={StyleSheet.absoluteFill} angle={70}
          colors={[colors.accentSoft, colors.backgroundColor, colors.backgroundColor, colors.accentSoft]} />}
        <Scroll ref={scrollRef} {...edges?.scrollProps} {...webScroll} style={[styles.page, Platform.OS === 'web' && {
          scrollPaddingTop: top, scrollPaddingBottom: bottom,
          '--planit-scrollbar-top': top + 'px', '--planit-scrollbar-bottom': bottom + 'px',
        }]}
          keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" alwaysBounceVertical={false}
          contentInsetAdjustmentBehavior="never" automaticallyAdjustsScrollIndicatorInsets={false}
          scrollIndicatorInsets={{ top, bottom }}
          contentContainerStyle={[styles.messages, { paddingHorizontal: ios ? SPACE.xs : SPACE.lg,
            paddingTop: top + gap, paddingBottom: bottom + gap }]}>
          <View style={[styles.column, getSettingsColumnStyle(), conversation && styles.chatEnd]}>
            {welcome?.(stageHeight - top - bottom - gap * 2)}
            {children}
          </View>
        </Scroll>
      </Backdrop>
      {ios && bottom > 0 && <EdgeGradientScrim edge="bottom" color={colors.backgroundColor}
        navigation={{
          settings: global, bottomInset: insets.bottom, showTabs: navigationInset > 0,
          composer: composer && {
            bottom: composerBottom, height: composerHeight, inset: composerInset,
            maxWidth: READING_MAX_WIDTH, radius: BAR_HEIGHT / 2,
          },
        }}
        height={bottom} barHeight={bottom} intensity="subtle" blurOpacity={edges?.bottom} style={styles.iosEdge} />}
      <GlassHeaderLayout pointerEvents="box-none" enabled={ios && global?.blur !== false && global?.liquidGlass !== false}
        style={[styles.headerOverlay, ios && styles.iosEdge, ios && styles.headerInset, { height: top }]}
        backdrop={top > 0 && <EdgeGradientScrim edge="top" color={colors.backgroundColor} iosOnly={false}
          headerTop={hideHeader ? undefined : headerTop} height={top} barHeight={top}
          intensity="header" blurOpacity={edges?.top} />}>
        {!hideHeader && <View pointerEvents="box-none"
          style={[getSettingsColumnStyle(), !ios && styles.inset, styles.header, { marginTop: headerTop }]}
          onLayout={event => setHeaderHeight(event.nativeEvent.layout.height)}>
          <View style={styles.heading}>
            <ChatMaterial {...material} />
            <SnowEdge inset={HEADER_RADIUS} />
            <Pressable style={({ pressed, hovered }) => [styles.schedule, pressed && styles.pressed,
              hovered && scope?.onPress && { backgroundColor: colors.hoverColor }]}
              disabled={!scope?.onPress || scope.disabled} onPress={scope?.onPress}
              accessibilityRole={scope?.onPress ? 'button' : 'header'} accessibilityState={scope?.accessibilityState}
              accessibilityLabel={scope ? [title, scope.label, scope.value].join(', ') : title}>
              {scope && <CalendarBlank size={19} weight="duotone" color={colors.accentTextColor} style={styles.icon} />}
              <Text numberOfLines={1} style={[TYPE.label, styles.name, { color: colors.textColor }]}>
                {scopeSummary || scope?.value || title}
              </Text>
              {scope?.onPress && <CaretDown size={14} color={colors.accentTextColor}
                style={[styles.icon, scope.accessibilityState.expanded && styles.up]} />}
            </Pressable>
          </View>
          {(menu || meter) && <View style={styles.actions}>
            <ChatMaterial {...material} />
            <SnowEdge inset={HEADER_RADIUS} />
            {meter}
            {menu}
          </View>}
        </View>}
      </GlassHeaderLayout>
      {!!composer && <View style={[styles.bar, styles.dock, {
        bottom: composerBottom, paddingHorizontal: ios ? composerInset - SPACE.md : SPACE.lg,
      }]}
        pointerEvents="box-none" onLayout={event => setComposerHeight(event.nativeEvent.layout.height)}>
        <View style={[getSettingsColumnStyle(), { maxHeight: composerLimit }]}>
          {composer(composerLimit, <ChatMaterial {...material} borderRadius={BAR_HEIGHT / 2} />)}
          <SnowEdge inset={BAR_HEIGHT / 2} />
        </View>
      </View>}
    </View>
  </View>;
}

export default function Assistant({ navigation, route, tabParams, assistantPending }) {
  const { lang } = useScheduleData();
  const { colors } = useAppTheme();
  const { isPremium } = useAccountAccess();
  const { scheduleId, voiceRequest, createRequest } = tabParams ?? route.params ?? {};
  return <TaskAssistant Layout={ChatLayout} lang={lang} themeColors={colors} isPremium={isPremium}
    assistantPending={assistantPending} onOpenSchedule={id => navigation.navigate('AssistantTab', { scheduleId: id })}
    scheduleId={typeof scheduleId === 'string' ? scheduleId : undefined}
    voiceRequest={typeof voiceRequest === 'number' ? voiceRequest : undefined}
    onVoiceHandled={() => navigation.setParams({ voiceRequest: undefined })}
    createRequest={typeof createRequest === 'number' ? createRequest : undefined}
    onCreateHandled={() => navigation.setParams({ createRequest: undefined })}
    onShowPremium={() => navigation.navigate('SettingsTab', { screen: 'Premium', initial: false })}
    onShowTasks={() => navigation.navigate('TasksTab')}
    onShowClass={lessonRef => navigation.navigate('ScheduleTab', {
      lessonViewIntent: { requestId: 'assistant-' + Date.now(), scheduleId: lessonRef.scheduleId, lessonRef },
    })}
    onPlanWeek={id => navigation.navigate('SettingsTab', {
      screen: 'WeeklyPlanner', initial: false, params: { fromTasks: true, scheduleIds: [id] },
    })} />;
}

const styles = StyleSheet.create({
  page: { flex: 1, minHeight: 0, minWidth: 0 },
  column: { flexGrow: 1, gap: SPACE.md },
  iosStage: { marginHorizontal: SPACE.md },
  iosEdge: { left: -SPACE.md, right: -SPACE.md },
  messages: { flexGrow: 1 },
  chatEnd: { justifyContent: 'flex-end' },
  bar: { position: 'absolute' },
  dock: { left: 0, right: 0 },
  headerOverlay: { position: 'absolute', top: 0, left: 0, right: 0 },
  headerInset: { paddingHorizontal: SPACE.md },
  inset: { width: '94%' },
  rim: { borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: SPACE.sm },
  heading: { flexShrink: 1, minWidth: 0 },
  schedule: { minHeight: 44, paddingHorizontal: SPACE.md, flexDirection: 'row',
    alignItems: 'center', gap: SPACE.xs, borderRadius: HEADER_RADIUS },
  actions: { flexDirection: 'row', alignItems: 'center', minHeight: 44, maxWidth: '65%' },
  icon: { flexShrink: 0 },
  name: { flexShrink: 1, minWidth: 0 },
  up: { transform: [{ rotate: '180deg' }] },
  pressed: { opacity: PRESSED_OPACITY },
});
