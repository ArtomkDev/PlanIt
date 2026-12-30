import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { CaretDown } from 'phosphor-react-native';
import { getInteractionStyle, WEB_TRANSITION } from './AppButton';
import { BAR_HEIGHT } from '../../config/layoutMetrics';
import { CONTROL_HEIGHT, RADIUS, SPACE, TYPE } from '../../config/uiTokens';

// The wide layout's bar above a screen or a section: the line under it sits at the same height everywhere.
// `left` and `right` take 44 px controls; `title` is a string or a node, `meta` a short caption beside it.
// `onTitlePress` turns the title into a menu-like button (with `titleRef` as the anchor of what it opens).
export default function AppToolbar({
  themeColors, left, title, meta, onTitlePress, titleRef, titleAccessibilityLabel, right, topInset = 0, style, testID,
}) {
  const titleText = typeof title === 'string' && (
    <Text
      accessibilityRole={onTitlePress ? undefined : 'header'}
      numberOfLines={1}
      style={[styles.title, { color: themeColors.textColor }]}
    >
      {title}
    </Text>
  );
  return (
    <View
      testID={testID}
      style={[styles.bar, {
        height: BAR_HEIGHT + topInset,
        paddingTop: topInset,
        backgroundColor: themeColors.backgroundColor,
        borderBottomColor: themeColors.borderColor,
      }, style]}
    >
      {!!left && <View style={styles.slot}>{left}</View>}
      <View style={styles.titleSlot}>
        {titleText && onTitlePress ? (
          <Pressable
            ref={titleRef}
            accessibilityRole="button"
            accessibilityLabel={titleAccessibilityLabel || title}
            onPress={onTitlePress}
            style={({ hovered, pressed }) => [
              styles.titleButton, WEB_TRANSITION, getInteractionStyle({ hovered, pressed, hoverColor: themeColors.hoverColor }),
            ]}
          >
            {titleText}
            <CaretDown size={14} color={themeColors.textColor2} weight="bold" />
          </Pressable>
        ) : titleText || title}
        {typeof meta === 'string'
          ? <Text numberOfLines={1} style={[styles.meta, { color: themeColors.textColor2 }]}>{meta}</Text>
          : meta}
      </View>
      {!!right && <View style={styles.slot}>{right}</View>}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexShrink: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACE.sm,
    paddingHorizontal: SPACE.lg,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  slot: { flexShrink: 0, flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  titleSlot: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  titleButton: {
    flexShrink: 1,
    minWidth: 0,
    minHeight: CONTROL_HEIGHT.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACE.xs,
    paddingHorizontal: SPACE.sm,
    borderRadius: RADIUS.control,
  },
  title: { ...TYPE.title, flexShrink: 1 },
  meta: { ...TYPE.caption, flexShrink: 0 },
});
