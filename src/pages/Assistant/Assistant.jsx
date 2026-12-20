import React, { useEffect, useRef, useState } from 'react';
import { Animated, Keyboard, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BlurTargetView, BlurView } from 'expo-blur';
import { CalendarBlank, CaretDown } from 'phosphor-react-native';
import AppBlur from '../../components/ui/AppBlur';
import AppGlass from '../../components/ui/AppGlass';
import EdgeGradientScrim from '../../components/ui/EdgeGradientScrim';
import GradientBackground from '../../components/ui/GradientBackground';
import { BAR_HEIGHT, getSettingsColumnStyle, getTabBarHeight, READING_MAX_WIDTH } from '../../config/layoutMetrics';
import { PRESSED_OPACITY, RADIUS, SPACE, TYPE } from '../../config/uiTokens';
import { useScheduleData, useScheduleLayout } from '../../context/ScheduleProvider';
import useAppTheme from '../../hooks/useAppTheme';
import useScrollEdgeBlur from '../../hooks/useScrollEdgeBlur';
import { resolveStudyBackground } from '../../utils/studyBackground';
import { useAccountAccess } from '../Settings/AccountAccessContext';
import TaskAssistant from '../Settings/components/Premium/TaskAssistant';

const HEADER_RADIUS = 28;

function ChatMaterial({ target, colors, colorScheme, borderRadius = Platform.OS === 'ios' ? HEADER_RADIUS : RADIUS.surface }) {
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
  const [typing, setTyping] = useState(() => Keyboard.isVisible());
  const [stageHeight, setStageHeight] = useState(0);
  const [header, setHeader] = useState({ height: 64 });
  const [composerHeight, setComposerHeight] = useState(BAR_HEIGHT);
  const target = useRef(null);
  const ios = Platform.OS === 'ios';
  useEffect(() => {
    if (Platform.OS === 'web') {
      const visible = window.visualViewport;
      if (!visible) return;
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
    }
    const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', () => setTyping(true));
    const hide = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => setTyping(false));
    return () => { show.remove(); hide.remove(); };
  }, []);

  const androidBlur = Platform.OS === 'android' && Platform.Version >= 31 && global?.blur !== false;
  const Backdrop = androidBlur ? BlurTargetView : View;
  const material = { colors, colorScheme, target: androidBlur ? target : null };
  const navigationInset = typing || viewport ? 0 : Math.max(insets.bottom, getTabBarHeight(tabBarHeight, insets.bottom));
  const height = Math.max(0, stageHeight - insets.top - navigationInset);
  const compact = height > 0 && height < 360;
  const hideHeader = height > 0 && height < 190 && !!composer;
  const gap = compact ? SPACE.xs : ios ? SPACE.sm : SPACE.md;
  const headerTop = insets.top + gap;
  const headerSpace = hideHeader ? 0 : header.height + gap;
  const top = insets.top + headerSpace;
  const headerGlass = !hideHeader && header.width
    ? [{ x: header.x + SPACE.md, y: header.y, width: header.width, height: header.height, radius: HEADER_RADIUS }]
    : [];
  const dockGap = typing || viewport ? gap : SPACE.lg;
  // The system accessory sits outside this view. Reserve a row for it in the conversation.
  const accessoryHeight = 48;
  const reservedHeight = composerHeight ? composerHeight + dockGap : accessoryHeight;
  const bottom = navigationInset + (composer ? reservedHeight : 0);
  const Scroll = ios ? Animated.ScrollView : ScrollView;
  const edges = useScrollEdgeBlur({ enabled: global?.blur !== false, topGap: gap, bottomGap: gap });
  const composerLimit = height ? Math.max(112, Math.min(height * 0.66, height - headerSpace - gap - dockGap)) : 320;
  // The tab navigator draws the photo behind the see-through page.
  const photo = !!resolveStudyBackground(global?.appearance, 'assistant');
  return <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    style={[styles.page, viewport, { backgroundColor: photo ? undefined : colors.backgroundColor,
      paddingLeft: insets.left, paddingRight: insets.right }]}>
    <View style={[styles.page, ios && styles.iosStage]}
      onLayout={event => setStageHeight(event.nativeEvent.layout.height)}>
      <Backdrop ref={target} style={styles.page}>
        {!ios && !photo && <GradientBackground pointerEvents="none" style={StyleSheet.absoluteFill} angle={70}
          colors={[colors.accentSoft, colors.backgroundColor, colors.backgroundColor, colors.accentSoft]} />}
        <Scroll ref={scrollRef} {...edges?.scrollProps} style={[styles.page, Platform.OS === 'web' && {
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
      {top > 0 && <EdgeGradientScrim edge="top" color={colors.backgroundColor} iosOnly={false}
        headerGlass={ios && global?.blur !== false && global?.liquidGlass !== false ? headerGlass : null}
        headerTop={hideHeader ? undefined : headerTop}
        height={top} barHeight={top} intensity="header" blurOpacity={edges?.top} style={ios && styles.iosEdge} />}
      {ios && bottom > 0 && <EdgeGradientScrim edge="bottom" color={colors.backgroundColor}
        navigation={{
          settings: global, bottomInset: insets.bottom, showTabs: navigationInset > 0,
          composer: composer && (composerHeight ? {
            bottom: navigationInset + dockGap, height: composerHeight, inset: SPACE.lg,
            maxWidth: READING_MAX_WIDTH, radius: BAR_HEIGHT / 2,
          } : { accessory: true, height: accessoryHeight }),
        }}
        height={bottom} barHeight={bottom} intensity="subtle" blurOpacity={edges?.bottom} style={styles.iosEdge} />}
      {!hideHeader && <View style={[getSettingsColumnStyle(), styles.bar, !ios && styles.inset, styles.header, { top: headerTop }]}
        onLayout={event => setHeader(event.nativeEvent.layout)}>
        <ChatMaterial {...material} />
        <View style={styles.headerRow}>
          <Pressable style={({ pressed, hovered }) => [styles.heading, pressed && styles.pressed,
            hovered && scope?.onPress && { backgroundColor: colors.hoverColor }]}
            disabled={!scope?.onPress} onPress={scope?.onPress}
            accessibilityRole={scope?.onPress ? 'button' : 'header'} accessibilityState={scope?.accessibilityState}
            accessibilityLabel={scope ? [title, scope.label, scope.value].join(', ') : title}>
            <View style={[styles.mark, !ios && { backgroundColor: colors.accentSoft }]}>
              <CalendarBlank size={22} weight="duotone" color={colors.accentTextColor} />
            </View>
            <View style={styles.headingText}>
              {(!compact || !scope) && <Text numberOfLines={1} style={[TYPE.subtitle, { color: colors.textColor }]}>{title}</Text>}
              {scope && <View style={styles.scope}>
                <Text numberOfLines={1} style={[TYPE.caption, styles.name, { color: colors.textColor2 }]}>{scopeSummary || scope.value}</Text>
                {scope.onPress && <CaretDown size={14} color={colors.accentTextColor}
                  style={scope.accessibilityState.expanded && styles.up} />}
              </View>}
            </View>
          </Pressable>
          {menu}
        </View>
        {meter}
      </View>}
      {!!composer && <View style={[styles.bar, styles.dock, {
        bottom: navigationInset + dockGap, paddingHorizontal: ios ? SPACE.lg - SPACE.md : SPACE.lg,
      }]}
        pointerEvents="box-none" onLayout={event => setComposerHeight(event.nativeEvent.layout.height)}>
        <View style={[getSettingsColumnStyle(), { maxHeight: composerLimit }]}>
          {composer(composerLimit, <ChatMaterial {...material} borderRadius={BAR_HEIGHT / 2} />)}
        </View>
      </View>}
    </View>
  </KeyboardAvoidingView>;
}

export default function Assistant({ navigation, route, tabParams }) {
  const { lang } = useScheduleData();
  const { colors } = useAppTheme();
  const { isPremium } = useAccountAccess();
  const { scheduleId, voiceRequest } = tabParams ?? route.params ?? {};
  return <TaskAssistant Layout={ChatLayout} lang={lang} themeColors={colors} isPremium={isPremium}
    scheduleId={typeof scheduleId === 'string' ? scheduleId : undefined}
    voiceRequest={typeof voiceRequest === 'number' ? voiceRequest : undefined}
    onVoiceHandled={() => navigation.setParams({ voiceRequest: undefined })}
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
  inset: { width: '94%' },
  rim: { borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  header: { padding: SPACE.sm, gap: SPACE.xs },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  mark: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center', borderRadius: RADIUS.card },
  heading: { flex: 1, minWidth: 0, minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: SPACE.md, borderRadius: RADIUS.control },
  headingText: { flex: 1, minWidth: 0 },
  scope: { flexDirection: 'row', alignItems: 'center', gap: SPACE.xs },
  name: { flexShrink: 1 },
  up: { transform: [{ rotate: '180deg' }] },
  pressed: { opacity: PRESSED_OPACITY },
});
