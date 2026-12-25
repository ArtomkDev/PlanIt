import React from "react";
import { View, Text, StyleSheet, Platform } from "react-native";
import Animated, { FadeIn, LinearTransition, Easing } from "react-native-reanimated";
import { TYPE } from "../../../config/uiTokens";
import useReducedMotionPreference from "../../../hooks/useReducedMotionPreference";
import { keepStillOnResize } from "../../../utils/layoutTransition";
import SettingsRow from "./SettingsRow";

const isAndroid = Platform.OS === "android";
const isWeb = Platform.OS === "web";
const customLayoutTransition = isWeb ? undefined : keepStillOnResize(LinearTransition.duration(200).easing(Easing.out(Easing.quad)));

export default function SettingsGroup({ 
  title, 
  children, 
  themeColors, 
  headerRight,
  contentStyle 
}) {
  const reduceMotion = useReducedMotionPreference();
  const validChildren = React.Children.toArray(children).filter(Boolean);
  const layoutTransition = reduceMotion ? undefined : customLayoutTransition;

  return (
    <Animated.View style={styles.container} layout={layoutTransition}>
      {(title || headerRight) && (
        <View style={styles.header}>
          {title ? (
            <Text accessibilityRole="header" aria-level={isWeb ? 2 : undefined} style={[
              styles.title, 
              { color: isAndroid ? themeColors.accentTextColor : themeColors.textColor2 }
            ]}>
              {title}
            </Text>
          ) : <View />}
          
          {headerRight && <View style={styles.headerRight}>{headerRight}</View>}
        </View>
      )}
      
      <Animated.View 
        style={[
          styles.contentContainer, 
          !isAndroid && {
            backgroundColor: themeColors.backgroundColor2,
            borderRadius: themeColors.radius ?? (Platform.OS === "ios" ? 16 : 12),
            ...(Platform.OS === "ios" ? { borderCurve: "continuous" } : null),
            overflow: "hidden",
          },
          contentStyle
        ]}
        layout={layoutTransition}
      >
        {validChildren.map((child, index) => {
          const isLast = index === validChildren.length - 1;
          // Only rows with a leading icon indent their text past the icon slot; all other children align with the edge padding.
          const hasLeadingIcon = child.type === SettingsRow && Boolean(child.props.icon);

          return (
            <Animated.View 
              key={child.key || `sg-item-${index}`} 
              entering={isWeb || reduceMotion ? undefined : FadeIn.duration(200)}
            >
              {child}
              {!isLast && !isAndroid && (
                <View style={[styles.separator, !hasLeadingIcon && styles.textOnlySeparator, { backgroundColor: themeColors.borderColor }]} />
              )}
            </Animated.View>
          );
        })}
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: { 
    marginBottom: isAndroid ? 12 : 24,
    width: '100%',
  },
  header: {
    flexDirection: "row",
    flexWrap: "wrap",
    columnGap: 8,
    rowGap: 4,
    justifyContent: "space-between",
    alignItems: "flex-end",
    marginBottom: 6,
    paddingHorizontal: 16, 
  },
  title: {
    flexShrink: 1,
    ...(isAndroid ? { fontSize: 14, fontWeight: "700" } : TYPE.section),
  },
  headerRight: {
    flexShrink: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  contentContainer: {
    marginHorizontal: 0,
  },
  separator: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 56,
  },
  textOnlySeparator: {
    marginLeft: 16,
  },
});
