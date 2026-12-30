import React, { useEffect, useRef } from "react";
import { Platform, ScrollView, StyleSheet, View } from "react-native";
import { CONTROL_HEIGHT, SURFACE } from "../../config/uiTokens";
import MenuItem from "./MenuItem";
import Popover from "./Popover";

const MENU_WIDTH = SURFACE.popoverWidth.sm;
const ITEM_HEIGHT = CONTROL_HEIGHT.md;
const MENU_PADDING = 6;

const moveFocus = (event, step) => {
  const items = [...event.currentTarget.querySelectorAll('[role="menuitem"]')];
  if (!items.length) return;
  const index = items.indexOf(document.activeElement);
  const nextIndex = index === -1
    ? (step > 0 ? 0 : items.length - 1)
    : (index + step + items.length) % items.length;
  items[nextIndex].focus();
};

// Anchor to a trigger ref or to the position of a pointer or keyboard context-menu event.
export default function ContextMenu({ visible, anchor, anchorRef, items, onClose, themeColors, accessibilityLabel }) {
  const pendingActionRef = useRef(null);
  useEffect(() => {
    if (visible) pendingActionRef.current = null;
  }, [visible]);
  // Callers clear the menu as it closes; it keeps its items while it fades out.
  const shownRef = useRef({ items, accessibilityLabel });
  if (visible) shownRef.current = { items, accessibilityLabel };
  const shown = shownRef.current;
  // On web the modal hands focus back to the item it was opened from once it has closed, so the chosen
  // action runs after that and can move focus itself (into a panel or a dialog).
  const runPendingAction = () => {
    const action = pendingActionRef.current;
    pendingActionRef.current = null;
    action?.();
  };
  const choose = (item) => {
    if (!visible) return;
    if (Platform.OS !== "web") {
      onClose();
      item.onPress();
      return;
    }
    pendingActionRef.current = item.onPress;
    onClose();
  };

  const handleKeyDown = (event) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    moveFocus(event, event.key === "ArrowDown" ? 1 : -1);
  };
  const isWeb = Platform.OS === "web";
  const menuHeight = shown.items.length * ITEM_HEIGHT + MENU_PADDING * 2;
  const rows = shown.items.map((item) => {
    const Icon = item.icon;
    return (
      <MenuItem
        key={item.key}
        accessibilityRole="menuitem"
        label={item.label}
        danger={item.destructive}
        themeColors={themeColors}
        onPress={() => choose(item)}
        renderIcon={Icon && (({ color, size }) => <Icon size={size} color={color} />)}
      />
    );
  });

  return (
    <Popover
      visible={visible}
      anchor={anchor}
      anchorRef={anchorRef}
      width={MENU_WIDTH}
      height={menuHeight}
      onClose={onClose}
      onDismiss={runPendingAction}
      themeColors={themeColors}
      accessibilityLabel={shown.accessibilityLabel}
    >
      {({ height }) => (
        <View
          role="menu"
          aria-label={shown.accessibilityLabel}
          style={styles.menu}
          onKeyDown={isWeb ? handleKeyDown : undefined}
        >
          {!isWeb || height < menuHeight ? (
            <ScrollView contentContainerStyle={styles.rows} keyboardShouldPersistTaps="handled">
              {rows}
            </ScrollView>
          ) : <View style={styles.rows}>{rows}</View>}
        </View>
      )}
    </Popover>
  );
}

const styles = StyleSheet.create({
  menu: { flex: 1, minHeight: 0 },
  rows: { padding: MENU_PADDING },
});
