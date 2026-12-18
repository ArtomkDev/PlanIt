import React from "react";
import { TouchableOpacity, Text, StyleSheet, View, Platform } from "react-native";
import { PencilSimple } from "phosphor-react-native";
import { triggerHaptic } from "../../../utils/haptics";

const isAndroid = Platform.OS === "android";

export default function SettingsSelectionRow({
  label,
  hint, 
  isSelected = false,
  isAlreadySelected = false,
  onPress,
  onLongPress,
  onEdit, 
  leftContent,
  rightContent, 
  themeColors,
  editAccessibilityLabel,
}) {
  
  const androidBg = isSelected ? (themeColors.accentColor + '15') : themeColors.backgroundColor2;
  const iosBg = themeColors.backgroundColor2;

  const handlePress = () => {
    triggerHaptic("selection");
    onPress?.();
  };

  const handleLongPress = () => {
    triggerHaptic("longPress");
    onLongPress?.();
  };

  const handleEdit = () => {
    triggerHaptic("open");
    onEdit?.();
  };

  const containerStyle = [
    styles.container,
    {
      backgroundColor: isAndroid ? androidBg : iosBg,
      borderColor: isSelected ? themeColors.accentColor : (isAndroid ? themeColors.borderColor + '30' : themeColors.borderColor + '50'),
      opacity: isAlreadySelected ? 0.5 : 1,
      marginHorizontal: 0,
      marginBottom: 0,
    },
  ];

  const rowContent = (
    <>
      {leftContent && <View style={styles.leading}>{leftContent}</View>}
      <View style={styles.leftContainer}>
        <Text style={[
          styles.label,
          { color: isSelected ? themeColors.accentTextColor : themeColors.textColor },
          isSelected && { fontWeight: "bold" },
        ]}>
          {label}
        </Text>
        {hint && (
          <Text style={[
            styles.hint,
            { color: isSelected ? themeColors.accentTextColor : themeColors.textColor2 },
          ]}>
            {hint}
          </Text>
        )}
      </View>
      {!onEdit && rightContent ? <View style={styles.rightContainer}>{rightContent}</View> : null}
    </>
  );

  if (!onEdit) {
    return (
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityHint={hint}
        accessibilityState={{ selected: isSelected, disabled: isAlreadySelected }}
        aria-disabled={isAlreadySelected}
        style={containerStyle}
        onPress={!isAlreadySelected ? handlePress : undefined}
        activeOpacity={isAlreadySelected ? 1 : 0.7}
        onLongPress={onLongPress ? handleLongPress : undefined}
        delayLongPress={300}
      >
        {rowContent}
      </TouchableOpacity>
    );
  }

  return (
    <View style={containerStyle}>
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityHint={hint}
        accessibilityState={{ selected: isSelected, disabled: isAlreadySelected }}
        aria-disabled={isAlreadySelected}
        style={styles.mainAction}
        onPress={!isAlreadySelected ? handlePress : undefined}
        activeOpacity={isAlreadySelected ? 1 : 0.7}
        onLongPress={onLongPress ? handleLongPress : undefined}
        delayLongPress={300}
      >
        {rowContent}
      </TouchableOpacity>
      <View style={styles.rightContainer}>
        {rightContent}
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel={editAccessibilityLabel || label}
          accessibilityHint={hint}
          hitSlop={4}
          onPress={handleEdit}
          style={styles.editButton}
        >
          <PencilSimple size={20} color={themeColors.textColor2} weight="bold" />
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { 
    width: 'auto',
    paddingVertical: 14, 
    paddingHorizontal: 16, 
    borderRadius: 12, 
    flexDirection: 'row', 
    justifyContent: 'space-between', 
    alignItems: 'center',
    borderWidth: 1,
    minHeight: 56,
  },
  mainAction: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  leading: { marginRight: 12 },
  leftContainer: { 
    flex: 1, 
    minWidth: 0,
    justifyContent: 'center' 
  },
  rightContainer: { 
    flexShrink: 0,
    marginLeft: 12,
    flexDirection: 'row', 
    alignItems: 'center', 
    gap: 12 
  },
  label: { 
    fontSize: 16, 
    fontWeight: "500" 
  },
  hint: { 
    fontSize: 12, 
    marginTop: 4, 
    opacity: 0.8,
    fontWeight: "500"
  },
  editButton: { 
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 4
  },
});
