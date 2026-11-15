import React from 'react';
import { StyleSheet, Text } from 'react-native';
import { TYPE } from '../../config/uiTokens';

// The title of a group of rows, in menus, panels and settings. The caller sets its spacing through `style`.
export default function SectionLabel({ children, themeColors, style }) {
  return (
    <Text accessibilityRole="header" style={[styles.label, { color: themeColors.textColor2 }, style]}>
      {children}
    </Text>
  );
}

const styles = StyleSheet.create({
  label: { ...TYPE.section },
});
