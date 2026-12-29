import React, { forwardRef, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withDelay, withTiming } from 'react-native-reanimated';
import { Bell, CaretUpDown, SidebarSimple, SignIn } from 'phosphor-react-native';
import { useScheduleActions, useScheduleData, useScheduleLayout } from '../context/ScheduleProvider';
import { useBottomSheetPresentation } from '../context/BottomSheetPresentationContext';
import { useKeyBindings, useShortcutHandlers } from '../context/KeyBindingsContext';
import { useScheduleDate } from '../context/ScheduleDateContext';
import themes from '../config/themes';
import { RAIL_WIDTH, SIDEBAR_WIDTH } from '../config/layoutMetrics';
import { CURVES, motionDuration } from '../config/motion';
import { CONTROL_HEIGHT, RADIUS, SPACE } from '../config/uiTokens';
import ScheduleIcon from '../components/ScheduleIcon';
import { PublishedScheduleMark } from '../components/schedule/LiveScheduleBadge';
import { CurrentAccountIcon } from '../components/ui/AccountAvatar';
import { KeyCaps, useHoverTip } from '../components/ui/HoverTip';
import IconButton from '../components/ui/IconButton';
import MenuItem from '../components/ui/MenuItem';
import PlanItWordmark from '../components/ui/PlanItWordmark';
import ImportScheduleModal from '../components/modals/ImportScheduleModal';
import SchedulePickerSheet from '../pages/Schedule/components/SchedulePickerSheet';
import useCoarsePointer from '../hooks/useCoarsePointer';
import useNotifications from '../hooks/useNotifications';
import useReducedMotionPreference from '../hooks/useReducedMotionPreference';
import useWindowClass from '../hooks/useWindowClass';
import { getNavigationPlacement } from './navigationMetrics';
import SidebarCalendar, { getMonthCalendarHeight } from './SidebarCalendar';
import {
  createTooltipController, getSidebarTransition, getTooltipTransition, shouldAnimateToggle, TOOLTIP_SHIFT,
} from './sidebarMotion';
import { getScheduleListLabels } from '../utils/scheduleDisplay';
import { resolveScheduleColor, scheduleColorWithAlpha } from '../utils/scheduleColors';
import { t } from '../utils/i18n';

const SECONDARY_ROUTE = 'SettingsTab';
const ITEM_HEIGHT = CONTROL_HEIGHT.md;
const ITEM_GAP = SPACE.xs;
const SECTION_GAP = SPACE.lg;
const PADDING_TOP = SPACE.lg;
const PADDING_BOTTOM = SPACE.md;
// Rail icons sit centered in a 44 px column; the sidebar keeps the same inset so they do not move sideways.
const NAV_PADDING = (RAIL_WIDTH - ITEM_HEIGHT) / 2;
const SCHEDULE_CHIP_HEIGHT = 48;
const TOOLTIP_HEIGHT = 26;
// The canvas beside the sidebar follows every frame of the width, which re-lays out the day pager; Android
// tablets, which have the least headroom, switch at once until the animation is measured there.
const WIDTH_ANIMATION_PLATFORM = Platform.OS === 'web' || !!Platform.isPad;
const itemStackHeight = (count) => count * ITEM_HEIGHT + (count - 1) * ITEM_GAP;
// Everything around the calendar at its tallest: brand row, schedule chip, tabs, and the
// notifications, account and settings items below. A window shorter than this plus the month
// view keeps only the shown week, so those items stay on screen.
const sidebarChromeHeight = (tabs) => PADDING_TOP + PADDING_BOTTOM + ITEM_HEIGHT + SCHEDULE_CHIP_HEIGHT
  + itemStackHeight(tabs) + itemStackHeight(3) + 4 * SECTION_GAP;

// Rail buttons name themselves in a tooltip; it fades in after a short wait and shifts 4 px toward the canvas.
function RailTooltip({ visible, text, shortcut, themeColors, reduceMotion }) {
  const progress = useSharedValue(0);
  useEffect(() => {
    const { duration, curve } = getTooltipTransition(visible);
    progress.value = withTiming(visible ? 1 : 0, {
      duration: motionDuration(duration, reduceMotion),
      easing: Easing.bezier(...CURVES[curve]),
    });
  }, [progress, reduceMotion, visible]);
  const animatedStyle = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [{ translateX: (progress.value - 1) * TOOLTIP_SHIFT }],
  }));

  return (
    <Animated.View aria-hidden pointerEvents="none" style={[styles.tooltip, { backgroundColor: themeColors.textColor }, animatedStyle]}>
      <Text numberOfLines={1} style={[styles.tooltipText, { color: themeColors.backgroundColor }]}>{text}</Text>
      <KeyCaps shortcut={shortcut} themeColors={themeColors} inverted />
    </Animated.View>
  );
}

const SidebarItem = forwardRef(function SidebarItem({
  id, label, shortcut, focused = false, expanded, tooltips, reduceMotion, themeColors, accessibilityRole = 'tab', ...props
}, ref) {
  // A scroll view clips the rail's side tips. Use the web tooltip portal there.
  const { hoverProps, tip } = useHoverTip(!expanded && !tooltips ? { label, shortcut, themeColors } : {});
  return (
    <MenuItem
      ref={ref}
      label={label}
      shortcut={shortcut}
      selected={focused}
      accessibilityRole={accessibilityRole}
      iconOnly={!expanded}
      themeColors={themeColors}
      onHoverIn={() => tooltips?.controller.hover(id)}
      onHoverOut={() => tooltips?.controller.leave(id)}
      {...hoverProps}
      {...props}
    >
      {tooltips ? (
        <RailTooltip
          visible={tooltips.activeId === id}
          text={label}
          shortcut={shortcut}
          themeColors={themeColors}
          reduceMotion={reduceMotion}
        />
      ) : tip}
    </MenuItem>
  );
});

const runTiming = ({ to, delay, duration, curve }) => (
  duration
    ? withDelay(delay, withTiming(to, { duration, easing: Easing.bezier(...CURVES[curve]) }))
    : to
);

export default function PlanItSidebar({
  state, descriptors, navigation, insets, variant, notificationsAnchorRef, onOpenNotifications, onSignIn, hidden,
  // Under the settings dialog the sidebar stays visible but must not react to the app's shortcuts.
  covered = false,
}) {
  const { user, guest, global: globalSettings, schedule, schedules, publishedScheduleIds, lang } = useScheduleData();
  const { setGlobalDraft } = useScheduleActions();
  const { setSidebarPreference } = useScheduleLayout();
  const { hasPresentedSheets } = useBottomSheetPresentation();
  const keyBindings = useKeyBindings();
  const { windowClass, supportsWideLayout, height } = useWindowClass();
  const scheduleDate = useScheduleDate();
  const coarsePointer = useCoarsePointer();
  const [mode, accent] = globalSettings?.theme || ['light', 'blue'];
  const themeColors = themes.getColors(mode, accent);
  const expanded = variant === 'sidebar';
  const reduceMotion = useReducedMotionPreference();
  // While the labels fade out the sidebar layout stays, and only then does the layout switch to the rail.
  const [collapsing, setCollapsing] = useState(false);
  const layoutExpanded = expanded || collapsing;
  const toggledAt = useRef(0);
  const wasExpanded = useRef(expanded);
  const progress = useSharedValue(expanded ? 1 : 0);
  const labels = useSharedValue(expanded ? 1 : 0);
  const [tooltipId, setTooltipId] = useState(null);
  const [tooltipController] = useState(() => createTooltipController({ onChange: setTooltipId }));
  const tooltips = useMemo(() => ({ controller: tooltipController, activeId: tooltipId }), [tooltipController, tooltipId]);
  const { unreadCount } = useNotifications();
  const [schedulePickerVisible, setSchedulePickerVisible] = useState(false);
  const [importMode, setImportMode] = useState(null);
  const scheduleChipRef = useRef(null);
  const focusedRouteName = state.routes[state.index]?.name;
  const assistantScheduleId = focusedRouteName === 'AssistantTab' && state.routes[state.index]?.params?.scheduleId;
  const scheduleFocused = focusedRouteName === 'ScheduleTab';
  const settingsRef = useRef(null);
  const wasHidden = useRef(false);
  useEffect(() => {
    if (wasHidden.current && !hidden && typeof document !== 'undefined' && document.activeElement === document.body) {
      settingsRef.current?.focus({ preventScroll: true });
    }
    wasHidden.current = hidden;
  }, [hidden]);

  const focusedKey = state.routes[state.index]?.key;
  const { buttonTitle: scheduleName, label: scheduleLabel, published } = getScheduleListLabels(
    schedule, lang, publishedScheduleIds, t('common.schedule', lang),
  );
  const scheduleColor = resolveScheduleColor(schedule, themeColors.accentColor);
  const scheduleList = Array.isArray(schedules) ? schedules.filter(Boolean) : [];

  const openRoute = (route) => {
    const focused = route.key === focusedKey;
    const event = navigation.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
    if (!focused && !event.defaultPrevented) {
      if (route.name === SECONDARY_ROUTE) navigation.navigate(route.name, { screen: 'SettingsOverview', pop: true });
      else navigation.navigate(route.name, route.name === 'AssistantTab' ? {} : route.params);
    }
  };

  const openSettingsScreen = (screen, params) => {
    setSchedulePickerVisible(false);
    navigation.navigate(SECONDARY_ROUTE, { screen, params, initial: false });
  };

  // Only a switch the user asked for moves; a window resize or a settings change snaps to the new width.
  useEffect(() => {
    if (wasExpanded.current === expanded) return;
    wasExpanded.current = expanded;
    const transition = getSidebarTransition(expanded, shouldAnimateToggle(toggledAt.current, Date.now()));
    toggledAt.current = 0;
    progress.value = runTiming(transition.width);
    labels.value = runTiming(transition.labels);
  }, [expanded, labels, progress]);

  useEffect(() => {
    if (!collapsing) return undefined;
    const timer = setTimeout(() => setCollapsing(false), getSidebarTransition(false, true).holdLayout);
    return () => clearTimeout(timer);
  }, [collapsing]);

  useEffect(() => () => tooltipController.dispose(), [tooltipController]);

  const insetLeft = insets?.left || 0;
  const rootWidthStyle = useAnimatedStyle(() => ({
    width: RAIL_WIDTH + (SIDEBAR_WIDTH - RAIL_WIDTH) * progress.value + insetLeft,
  }));
  const labelStyle = useAnimatedStyle(() => ({ opacity: labels.value }));
  const toggleLabel = t(expanded ? 'main_layout.collapse_sidebar' : 'main_layout.expand_sidebar', lang);
  // Collapsing keeps the automatic mode whenever it already gives the wanted layout.
  const toggleSidebar = () => {
    const animate = WIDTH_ANIMATION_PLATFORM && !reduceMotion;
    toggledAt.current = animate ? Date.now() : 0;
    setCollapsing(animate && expanded);
    const next = expanded ? 'rail' : 'sidebar';
    const automatic = getNavigationPlacement(windowClass, supportsWideLayout, 'auto');
    if (next === 'rail') setSidebarPreference(automatic === 'rail' ? 'auto' : 'collapsed');
    else setSidebarPreference(automatic === 'sidebar' ? 'auto' : 'expanded');
  };

  const openRouteByName = (name) => {
    const route = state.routes.find((item) => item.name === name);
    if (route) openRoute(route);
  };
  useShortcutHandlers({
    toggleSidebar,
    goSchedule: () => openRouteByName('ScheduleTab'),
    goTasks: () => openRouteByName('TasksTab'),
    openSettings: () => openRouteByName(SECONDARY_ROUTE),
  }, !hidden && !covered && !hasPresentedSheets);
  const routeShortcuts = {
    ScheduleTab: keyBindings.goSchedule, TasksTab: keyBindings.goTasks, SettingsTab: keyBindings.openSettings,
  };

  const primaryRoutes = state.routes.filter((route) => route.name !== SECONDARY_ROUTE);
  const secondaryRoutes = state.routes.filter((route) => route.name === SECONDARY_ROUTE);
  const showCalendar = layoutExpanded && scheduleFocused && !!scheduleDate?.visibleDate;
  const topInset = Math.max(insets?.top || 0, 0);
  const bottomInset = Math.max(insets?.bottom || 0, 0);
  const availableHeight = height - topInset - bottomInset - sidebarChromeHeight(primaryRoutes.length);
  const lowWindow = availableHeight < getMonthCalendarHeight(coarsePointer);
  const showRailTips = !layoutExpanded && availableHeight >= 0;
  useEffect(() => {
    if (!showRailTips) tooltipController.leaveRail();
  }, [showRailTips, tooltipController]);
  const itemProps = { expanded: layoutExpanded, tooltips: showRailTips ? tooltips : null, reduceMotion, themeColors, labelStyle };
  const renderRoute = (route) => {
    const { options } = descriptors[route.key];
    const label = typeof options.tabBarLabel === 'string' ? options.tabBarLabel : (options.title || route.name);
    return (
      <SidebarItem
        {...itemProps}
        ref={route.name === SECONDARY_ROUTE ? settingsRef : undefined}
        key={route.key}
        id={route.key}
        label={label}
        accessibilityLabel={options.tabBarAccessibilityLabel}
        shortcut={Platform.OS === 'web' ? routeShortcuts[route.name] : undefined}
        badge={options.tabBarBadge}
        focused={route.key === focusedKey}
        onPress={() => openRoute(route)}
        delayLongPress={350}
        onLongPress={route.name === 'AssistantTab' ? () => navigation.emit({ type: 'tabLongPress', target: route.key }) : undefined}
        renderIcon={({ color, size, selected }) => options.tabBarIcon?.({ color, size, focused: selected }) ?? null}
      />
    );
  };

  const body = (
    <ScrollView style={[styles.scroll, showRailTips && styles.unclipped]} contentContainerStyle={styles.scrollContent}>
      <Pressable
        ref={scheduleChipRef}
        accessibilityRole="button"
        accessibilityLabel={`${t('schedule.header.switch_schedule', lang)}: ${scheduleLabel}`}
        onPress={() => setSchedulePickerVisible(true)}
        style={({ hovered, pressed }) => [
          layoutExpanded ? styles.scheduleChip : styles.railScheduleChip,
          layoutExpanded && {
            borderColor: themeColors.borderColor,
            backgroundColor: hovered ? themeColors.backgroundColor : themeColors.backgroundColor2,
          },
          { opacity: pressed ? 0.72 : 1 },
        ]}
      >
        <ScheduleIcon
          icon={schedule?.icon}
          name={scheduleName}
          size={layoutExpanded ? 30 : 44}
          iconSize={layoutExpanded ? 17 : 24}
          backgroundColor={scheduleColorWithAlpha(scheduleColor, 0.16)}
          color={scheduleColor}
        />
        {published && <PublishedScheduleMark themeColors={themeColors} />}
        {layoutExpanded && (
          <Animated.View style={[styles.scheduleLabel, labelStyle]}>
            <Text numberOfLines={1} style={[styles.scheduleName, { color: themeColors.textColor }]}>
              {scheduleName}
            </Text>
            <CaretUpDown size={16} color={themeColors.textColor2} weight="bold" />
          </Animated.View>
        )}
      </Pressable>

      <View style={styles.group}>{primaryRoutes.map(renderRoute)}</View>

      <View style={styles.middle}>
        {showCalendar && (
          <Animated.View style={labelStyle}>
            <SidebarCalendar
              key={lowWindow ? 'week' : 'month'}
              date={scheduleDate.visibleDate}
              schedule={schedule}
              themeColors={themeColors}
              lang={lang}
              onSelectDate={date => scheduleDate.requestDate(date, schedule?.id)}
              compact={lowWindow}
              coarsePointer={coarsePointer}
            />
          </Animated.View>
        )}
      </View>

      <View style={styles.group}>
        <SidebarItem
          {...itemProps}
          ref={notificationsAnchorRef}
          id="notifications"
          accessibilityRole="button"
          label={t('settings.menu.notifications.title', lang)}
          badge={unreadCount}
          onPress={onOpenNotifications}
          renderIcon={({ color, size }) => <Bell size={size} color={color} weight={unreadCount > 0 ? 'fill' : 'regular'} />}
        />
        {!!user?.uid && !guest && (
          <SidebarItem
            {...itemProps}
            id="account"
            accessibilityRole="button"
            label={t('settings.menu.account_settings.title', lang)}
            onPress={() => navigation.navigate(SECONDARY_ROUTE, { screen: 'AccountSettings', initial: false })}
            renderIcon={({ size }) => <CurrentAccountIcon size={size} />}
          />
        )}
        {!!onSignIn && (
          <SidebarItem
            {...itemProps}
            id="sign-in"
            accessibilityRole="button"
            label={t('settings.layer.sign_in', lang)}
            onPress={onSignIn}
            renderIcon={({ color, size }) => <SignIn size={size} color={color} />}
          />
        )}
        {secondaryRoutes.map(renderRoute)}
      </View>
    </ScrollView>
  );

  return (
    <Animated.View
      {...(Platform.OS === 'web' && { onPointerLeave: tooltipController.leaveRail })}
      style={[
        styles.root,
        hidden && { display: 'none' },
        rootWidthStyle,
        {
          paddingLeft: insetLeft + NAV_PADDING,
          paddingRight: NAV_PADDING,
          paddingTop: topInset + PADDING_TOP,
          paddingBottom: bottomInset + PADDING_BOTTOM,
          backgroundColor: themeColors.backgroundColor2,
          borderRightColor: themeColors.borderColor,
        },
      ]}
    >
      <View style={styles.brandRow}>
        <IconButton
          icon={SidebarSimple}
          iconColor={themeColors.textColor2}
          themeColors={themeColors}
          accessibilityLabel={toggleLabel}
          accessibilityState={{ expanded }}
          aria-expanded={expanded}
          tooltip={toggleLabel}
          shortcut={Platform.OS === 'web' ? keyBindings.toggleSidebar : undefined}
          onPress={toggleSidebar}
        />
        {layoutExpanded && (
          <Animated.View style={[styles.brand, labelStyle]}>
            <PlanItWordmark
              fontSize={26}
              color={themeColors.textColor}
              isDark={mode === 'dark' || mode === 'oled'}
              style={styles.wordmark}
            />
          </Animated.View>
        )}
      </View>
      {body}

      <SchedulePickerSheet
        visible={schedulePickerVisible}
        anchorRef={scheduleChipRef}
        onSelectSchedule={assistantScheduleId ? id => {
          setGlobalDraft(previous => ({ ...previous, currentScheduleId: id }));
          navigation.navigate('AssistantTab', { scheduleId: undefined, voiceRequest: undefined });
        } : undefined}
        onClose={() => setSchedulePickerVisible(false)}
        onEditSchedule={(scheduleId = schedule?.id) => scheduleId && openSettingsScreen('ScheduleEditorScreen', { scheduleId })}
        onAddSchedule={() => openSettingsScreen('ScheduleEditorScreen', { isNew: true })}
        onImportSchedule={setImportMode}
        onManageSchedules={() => openSettingsScreen('ScheduleSwitcher')}
      />
      <ImportScheduleModal visible={!!importMode} initialRecognition={importMode === 'recognition'}
        onBackToPicker={() => setSchedulePickerVisible(true)}
        onClose={() => setImportMode(null)} />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  root: {
    height: '100%',
    borderRightWidth: StyleSheet.hairlineWidth,
    gap: SECTION_GAP,
    // Rail tooltips reach over the screen next to the sidebar.
    zIndex: 10,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  brand: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    overflow: 'hidden',
  },
  wordmark: {
    flex: 1,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  scheduleChip: {
    minHeight: SCHEDULE_CHIP_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 9,
    borderRadius: 14,
    borderWidth: 1,
  },
  railScheduleChip: {
    minHeight: SCHEDULE_CHIP_HEIGHT,
    justifyContent: 'center',
    alignSelf: 'flex-start',
    borderRadius: 14,
  },
  scheduleLabel: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  scheduleName: {
    flex: 1,
    minWidth: 0,
    fontSize: 14,
    fontWeight: '600',
  },
  group: {
    gap: ITEM_GAP,
  },
  middle: { flexGrow: 1 },
  scroll: {
    flex: 1,
    marginHorizontal: -NAV_PADDING,
  },
  unclipped: Platform.OS === 'web' && { overflowX: 'visible', overflowY: 'visible' },
  scrollContent: {
    flexGrow: 1,
    gap: SECTION_GAP,
    paddingHorizontal: NAV_PADDING,
  },
  tooltip: {
    position: 'absolute',
    left: '100%',
    top: (ITEM_HEIGHT - TOOLTIP_HEIGHT) / 2,
    height: TOOLTIP_HEIGHT,
    // Clears the rail's edge by 4 px.
    marginLeft: NAV_PADDING + SPACE.xs,
    paddingHorizontal: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACE.sm,
    borderRadius: RADIUS.small,
  },
  tooltipText: {
    fontSize: 13,
    fontWeight: '600',
  },
});
