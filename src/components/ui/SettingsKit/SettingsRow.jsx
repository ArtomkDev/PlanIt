import React, { forwardRef } from "react";
import { TouchableOpacity, Text, StyleSheet, View, Platform } from "react-native";
import { CaretRight } from "phosphor-react-native";
import { triggerHaptic } from "../../../utils/haptics";
import MorphingLoader from "../MorphingLoader";
import SelectionButton, { isSelectionRole } from "../SelectionButton";

const isAndroid = Platform.OS === "android";
const LOADER_SIZE = 22;

// The ref lets a popover open next to the row that triggered it. While `loading`, a loader covers the content on the
// right, which keeps its place so the text does not reflow.
const SettingsRow = forwardRef(function SettingsRow({
  label,
  desc,
  value,
  icon: Icon,
  leading,
  onPress,
  onLongPress,
  themeColors,
  rightContent,
  trailingAction,
  danger = false,
  showCaret = true,
  disabled = false,
  loading = false,
  iconColor,
  iconBgColor,
  iconWeight,
  skipHaptic = false,
  accessibilityLabel,
  accessibilityHint,
  accessibilityRole,
  accessibilityState,
  rightContentPointerEvents = "auto",
  valuePosition = "trailing",
  wrapRightContent = false,
}, ref) {
  const checkable = Platform.OS === 'web' && isSelectionRole(accessibilityRole);
  const Component = onPress ? (checkable ? SelectionButton : TouchableOpacity) : View;

  const mainColor = danger ? themeColors.dangerColor : themeColors.textColor;
  const calculatedIconColor = iconColor || (danger ? themeColors.dangerColor : themeColors.accentColor);
  const calculatedIconBgColor = iconBgColor || (danger ? themeColors.dangerSoft : themeColors.accentColor + '15');
  const resolvedAccessibilityLabel = accessibilityLabel || [label, typeof value === "string" ? value : null].filter(Boolean).join(", ");
  const resolvedAccessibilityRole = accessibilityRole || (onPress ? "button" : undefined);
  const resolvedAccessibilityState = onPress || loading
    ? { disabled, ...(accessibilityState || {}), ...(loading && { disabled: true, busy: true }) }
    : accessibilityState;

  const handlePress = () => {
    if (!onPress || disabled || loading) return;
    if (!skipHaptic) triggerHaptic(danger ? "warning" : "selection");
    onPress();
  };

  const handleLongPress = () => {
    if (!onLongPress || disabled || loading) return;
    triggerHaptic("longPress");
    onLongPress();
  };

  const platformStyle = isAndroid ? {
    backgroundColor: themeColors.backgroundColor2,
    borderRadius: themeColors.radius ?? 12,
    marginBottom: 6,
  } : { backgroundColor: "transparent" };
  const row = (
    <Component
      ref={ref}
      accessibilityRole={resolvedAccessibilityRole}
      accessibilityLabel={onPress ? resolvedAccessibilityLabel : undefined}
      accessibilityHint={onPress ? accessibilityHint : undefined}
      accessibilityState={resolvedAccessibilityState}
      {...(Platform.OS === "web" ? {
        "aria-checked": resolvedAccessibilityState?.checked,
        "aria-selected": resolvedAccessibilityState?.selected,
        "aria-expanded": resolvedAccessibilityState?.expanded,
        "aria-disabled": resolvedAccessibilityState?.disabled,
        "aria-busy": resolvedAccessibilityState?.busy,
        dataSet: onPress && !disabled && !loading ? { planitHover: "row" } : undefined,
      } : {})}
      style={[
        styles.row,
        wrapRightContent && styles.wrappingRow,
        disabled && !loading && styles.disabled,
        trailingAction ? styles.rowWithAction : platformStyle,
      ]}
      onPress={onPress ? handlePress : undefined}
      onLongPress={onLongPress ? handleLongPress : undefined}
      delayLongPress={350}
      activeOpacity={Component === TouchableOpacity ? 0.7 : undefined}
      disabled={disabled || loading}
    >
      <View style={[styles.left, wrapRightContent && styles.wrappingLabel]}>
        {leading ? <View style={styles.leading}>{leading}</View> : Icon && (
          <View style={[styles.iconContainer, { backgroundColor: calculatedIconBgColor }]}>
            <Icon size={20} color={calculatedIconColor} weight={iconWeight || "regular"} />
          </View>
        )}
        <View style={styles.textContainer}>
          <Text style={[styles.label, { color: mainColor }]}>{label}</Text>
          {valuePosition === "below" && !!value && <Text style={[styles.detail, { color: themeColors.textColor2 }]}>{value}</Text>}
          {!!desc && <Text style={[styles.desc, { color: themeColors.textColor2 }]}>{desc}</Text>}
        </View>
      </View>

      <View
        style={[styles.right, wrapRightContent && styles.wrappingControls, loading && styles.covered]}
        pointerEvents={
          Platform.OS === "ios"
          && rightContentPointerEvents === "none"
          && accessibilityRole === "switch"
          && !disabled
          && !loading
          && require("../../../utils/iosGlass").isIOSLiquidGlassRuntimeSupported()
            ? "auto"
            : rightContentPointerEvents
        }
      >
        {rightContent || (valuePosition === "trailing" && !!value && <Text style={[styles.value, { color: themeColors.textColor2 }]}>{value}</Text>)}
        {showCaret && !!onPress && <CaretRight size={18} color={themeColors.textColor3 || "#aaa"} weight="bold"
          style={[styles.caret, resolvedAccessibilityState?.expanded && styles.caretExpanded]} />}
      </View>
      {loading && <View pointerEvents="none" style={styles.loader}>
        <MorphingLoader size={LOADER_SIZE} color={danger ? themeColors.dangerColor : themeColors.textColor2} />
      </View>}
    </Component>
  );
  if (!trailingAction) return row;

  return (
    <View style={[styles.actionRow, platformStyle]}>
      {row}
      <View style={styles.trailingAction}>{trailingAction}</View>
    </View>
  );
});

export default SettingsRow;

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 12,
    paddingHorizontal: 16,
    minHeight: 56,
  },
  left: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", marginRight: 12 },
  textContainer: { flex: 1, minWidth: 0 },
  right: { flexShrink: 0, maxWidth: "44%", flexDirection: "row", alignItems: "center", justifyContent: 'flex-end' },
  wrappingRow: { flexWrap: "wrap", columnGap: 12, rowGap: 8 },
  actionRow: { flexDirection: "row", alignItems: "center" },
  rowWithAction: { flex: 1, minWidth: 0, paddingRight: 4 },
  trailingAction: { marginRight: 8 },
  wrappingLabel: { flexBasis: 184, maxWidth: "100%", marginRight: 0 },
  wrappingControls: { maxWidth: "100%", marginLeft: "auto" },
  iconContainer: { width: 32, height: 32, borderRadius: 8, justifyContent: "center", alignItems: "center", marginRight: 12 },
  // Content in place of the icon, such as an avatar, keeps the icon's spacing from the label.
  leading: { marginRight: 12 },
  label: { fontSize: 16, fontWeight: "500" },
  desc: { fontSize: 13, marginTop: 2 },
  detail: { fontSize: 14, lineHeight: 20, marginTop: 2 },
  value: { flexShrink: 1, fontSize: 16, textAlign: 'right' },
  caret: { flexShrink: 0, marginLeft: 6 },
  caretExpanded: { transform: [{ rotate: "90deg" }] },
  disabled: { opacity: 0.5 },
  covered: { minWidth: 32, opacity: 0 },
  loader: { position: "absolute", top: 0, bottom: 0, right: 16, justifyContent: "center" },
});
