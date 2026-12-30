import React, { forwardRef } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { CONTROL_HEIGHT, PRESSED_OPACITY, RADIUS, SPACE, TYPE } from '../../config/uiTokens';
import { toAriaKeyShortcuts } from '../../utils/keyShortcuts';
import { KeyCaps } from './HoverTip';
import SelectionButton, { isSelectionRole } from './SelectionButton';

export const MENU_ITEM_ICON_SIZE = 20;
const ICON_GAP = 10;

export const formatBadge = (count) => (count > 99 ? '99+' : String(count));

// The selected item and an accent item (a primary action) take the accent; a danger item takes the danger color.
// Hover and press tint the background.
export const getMenuItemColors = (
  themeColors, { selected = false, accent = false, danger = false, hovered = false, pressed = false } = {},
) => {
  const tint = selected || accent ? themeColors.accentTextColor : danger ? themeColors.dangerColor : null;
  let backgroundColor = 'transparent';
  if (selected) backgroundColor = themeColors.accentSoft;
  else if (pressed) backgroundColor = themeColors.pressedColor;
  else if (hovered) backgroundColor = themeColors.hoverColor;
  return {
    backgroundColor,
    iconColor: tint || themeColors.textColor2,
    labelColor: tint || themeColors.textColor,
    // A selected item has no darker tint left to show the press, so it dims instead.
    opacity: selected && pressed ? PRESSED_OPACITY : 1,
  };
};

// One menu row for the sidebar, the settings menu and, later, context menus and popovers.
// `iconOnly` drops the label for the rail: the row keeps its layout and a 44 px minimum, and the caller
// names it with a tooltip passed as children; otherwise children end the row, such as a check mark.
// `labelStyle` lets a sidebar fade the label in and out; other props, such as `accessibilityState`, reach the pressable.
// `shortcut` keys show at the end of a labeled row while it is hovered or focused.
const MenuItem = forwardRef(function MenuItem({
  label, renderIcon, themeColors, selected = false, current, accent = false, danger = false, iconOnly = false,
  badge = 0, dot = false, shortcut, accessibilityRole = 'button', disabled = false,
  onPress, onHoverIn, onHoverOut, labelStyle, style, children, ...rest
}, ref) {
  const showDot = dot || (iconOnly && badge > 0);
  const badgeLabel = formatBadge(badge);
  const Component = isSelectionRole(accessibilityRole) && Platform.OS === 'web' ? SelectionButton : Pressable;

  return (
    <Component
      {...rest}
      ref={ref}
      accessibilityRole={accessibilityRole}
      aria-selected={accessibilityRole === 'tab' ? selected : rest.accessibilityState?.selected}
      aria-checked={rest.accessibilityState?.checked}
      aria-expanded={rest.accessibilityState?.expanded}
      aria-current={current}
      aria-keyshortcuts={toAriaKeyShortcuts(shortcut)}
      accessibilityLabel={rest.accessibilityLabel ?? (badge > 0 ? `${label}, ${badgeLabel}` : label)}
      disabled={disabled}
      onPress={onPress}
      onHoverIn={onHoverIn}
      onHoverOut={onHoverOut}
      style={({ hovered, focused, pressed }) => {
        const { backgroundColor, opacity } = getMenuItemColors(themeColors, {
          selected, accent, danger, hovered: hovered || focused, pressed,
        });
        return [styles.item, iconOnly && styles.iconOnly, { backgroundColor, opacity }, style];
      }}
    >
      {({ hovered, focused, pressed }) => {
        const { iconColor, labelColor } = getMenuItemColors(themeColors, {
          selected, accent, danger, hovered: hovered || focused, pressed,
        });
        return (
          <>
            {!!renderIcon && (
              <View style={styles.icon}>
                {renderIcon({ color: iconColor, size: MENU_ITEM_ICON_SIZE, selected })}
                {showDot && (
                  <View style={[styles.dot, { backgroundColor: themeColors.accentColor, borderColor: themeColors.backgroundColor2 }]} />
                )}
              </View>
            )}
            {!iconOnly && (
              <Animated.View style={[styles.labelGroup, labelStyle]}>
                <Text numberOfLines={1} style={[styles.label, { color: labelColor }]}>{label}</Text>
                {badge > 0 && (
                  <View style={[styles.badge, { backgroundColor: themeColors.accentColor }]}>
                    <Text style={[styles.badgeText, { color: themeColors.textOnAccent }]}>{badgeLabel}</Text>
                  </View>
                )}
                {!!shortcut && (hovered || focused) && <KeyCaps shortcut={shortcut} themeColors={themeColors} />}
              </Animated.View>
            )}
            {children}
          </>
        );
      }}
    </Component>
  );
});

export default MenuItem;

const styles = StyleSheet.create({
  item: {
    minHeight: CONTROL_HEIGHT.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: ICON_GAP,
    paddingHorizontal: SPACE.md,
    borderRadius: RADIUS.control,
  },
  iconOnly: {
    minWidth: CONTROL_HEIGHT.md,
  },
  icon: {
    position: 'relative',
  },
  labelGroup: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACE.sm,
  },
  label: {
    flex: 1,
    minWidth: 0,
    ...TYPE.label,
  },
  badge: {
    minWidth: 22,
    height: 22,
    borderRadius: 11,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: {
    fontSize: 12,
    fontWeight: '700',
  },
  dot: {
    position: 'absolute',
    top: -2,
    right: -4,
    width: 10,
    height: 10,
    borderRadius: 5,
    borderWidth: 2,
  },
});
