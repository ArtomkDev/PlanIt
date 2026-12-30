import React from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import MorphingLoader from './MorphingLoader';
import { useHoverTip } from './HoverTip';
import { ButtonGlassBackground, getInteractionStyle, TINT_BORDER_ALPHA, TINT_FILL_ALPHA, WEB_TRANSITION } from './AppButton';
import { CONTROL_HEIGHT, RADIUS } from '../../config/uiTokens';
import { colorWithAlpha } from '../../utils/gradientColors';
import { toAriaKeyShortcuts } from '../../utils/keyShortcuts';
import { triggerHaptic } from '../../utils/haptics';

const LOADER_SIZE = 22;
const ON_COLOR = Object.freeze({ background: 'rgba(255,255,255,0.2)', hover: 'rgba(255,255,255,0.14)', icon: '#FFFFFF' });

// `color` is for a button that belongs to something with a color of its own: `tinted` washes with it and `plain` draws its icon in it.
export const getIconButtonColors = (variant, colors, color) => {
  if (variant === 'tinted' && color) {
    return {
      background: colorWithAlpha(color, TINT_FILL_ALPHA, colors.backgroundColor2),
      border: colorWithAlpha(color, TINT_BORDER_ALPHA, colors.borderColor),
      icon: color,
      hover: colors.hoverColor,
    };
  }
  if (variant === 'tinted') return { background: colors.accentSoft, icon: colors.accentTextColor, hover: colors.hoverColor };
  if (variant === 'onColor') return { background: ON_COLOR.background, icon: ON_COLOR.icon, hover: ON_COLOR.hover };
  if (variant === 'glass') return { background: colors.backgroundColor3, icon: color || colors.textColor, hover: colors.hoverColor };
  return { background: 'transparent', icon: color || colors.textColor, hover: colors.hoverColor };
};

// Extra props such as `aria-*` or `dataSet` go to the pressable; `children` render under the icon.
// `shortcut` names the keys that do the same; on the web a hover shows them with the label (or `tooltip`).
const IconButton = React.forwardRef(function IconButton({
  icon: Icon, onPress, accessibilityLabel, themeColors, variant = 'plain', color, size = CONTROL_HEIGHT.md, iconSize = 20,
  iconWeight = 'regular', iconColor, disabled = false, loading = false, accessibilityState, haptic, tooltip, shortcut, style,
  children, hitSlop, ...rest
}, ref) {
  const colors = getIconButtonColors(variant, themeColors, color);
  const hasGlass = Platform.OS === 'ios' && variant === 'glass';
  const extraInset = Platform.OS === 'ios' && size < CONTROL_HEIGHT.md ? (CONTROL_HEIGHT.md - size) / 2 : undefined;
  const icon = !loading && <Icon size={iconSize} color={iconColor || colors.icon} weight={iconWeight} />;
  const hoverTip = useHoverTip({
    label: tooltip || (shortcut ? accessibilityLabel : undefined), shortcut, themeColors, disabled: disabled || loading,
  });
  const press = () => {
    if (haptic) triggerHaptic(haptic);
    onPress?.();
  };

  return (
    <Pressable
      hitSlop={hitSlop ?? extraInset}
      {...rest}
      {...hoverTip.hoverProps}
      {...(shortcut && { 'aria-keyshortcuts': toAriaKeyShortcuts(shortcut) })}
      ref={ref}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ ...accessibilityState, disabled: disabled || loading, busy: loading }} aria-disabled={disabled || loading} aria-busy={loading}
      disabled={disabled || loading}
      onPress={press}
      style={({ hovered, pressed }) => [
        styles.button,
        { width: size, height: size, backgroundColor: hasGlass ? 'transparent' : colors.background },
        hasGlass && { borderRadius: size / 2 },
        colors.border && { borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
        WEB_TRANSITION,
        !loading && (hasGlass
          ? pressed && !disabled && styles.glassPressed
          : getInteractionStyle({ hovered, pressed, disabled, hoverColor: colors.hover })),
        style,
      ]}
    >
      {hasGlass && <ButtonGlassBackground borderRadius={size / 2} themeColors={themeColors}
        solidColor={colors.background} interactive={!disabled && !loading} />}
      {loading
        ? <View pointerEvents="none"><MorphingLoader size={LOADER_SIZE} color={iconColor || colors.icon} /></View>
        : hasGlass ? <View pointerEvents="none" style={getInteractionStyle({ disabled })}>{icon}</View> : icon}
      {!loading && children}
      {hoverTip.tip}
    </Pressable>
  );
});

export default IconButton;

const styles = StyleSheet.create({
  button: {
    borderRadius: RADIUS.control,
    alignItems: 'center',
    justifyContent: 'center',
    ...(Platform.OS === 'ios' && { borderCurve: 'continuous' }),
  },
  glassPressed: { transform: [{ scale: 0.97 }] },
});
