import React, { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Animated, Easing, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { WifiHigh, WifiSlash } from "phosphor-react-native";
import AppGlass from "./ui/AppGlass";
import { RADIUS, SHADOW, TYPE } from "../config/uiTokens";
import { useScheduleData, useScheduleSync } from "../context/ScheduleProvider";
import useAppTheme from "../hooks/useAppTheme";
import useReducedMotionPreference from "../hooks/useReducedMotionPreference";
import { t } from "../utils/i18n";

const OFFLINE_VISIBLE_MS = 5000;
const RESTORED_VISIBLE_MS = 2500;
// Darker than the system green so the white glyph keeps 4.5:1.
const RESTORED_BADGE = "#217F38";
const isIOS = Platform.OS === "ios";
const useNativeDriver = Platform.OS !== "web";

export default function NetworkStatusToast() {
  const { isOnline } = useScheduleSync();
  const { user, lang } = useScheduleData();
  const { colors, colorScheme } = useAppTheme();
  const reduceMotion = useReducedMotionPreference();
  const insets = useSafeAreaInsets();
  const [status, setStatus] = useState(null);
  const [mounted, setMounted] = useState(false);
  const shownStatus = useRef(null);
  const wasOnline = useRef(isOnline);
  const presence = useRef(new Animated.Value(0)).current;
  const pulse = useRef(new Animated.Value(1)).current;
  const previousStatus = useRef(null);
  const hasUser = Boolean(user);
  if (status) shownStatus.current = status;

  useEffect(() => {
    const previous = wasOnline.current;
    wasOnline.current = isOnline;
    if (!hasUser) setStatus(null);
    else if (!isOnline) setStatus("offline");
    else if (previous === false) setStatus("restored");
  }, [hasUser, isOnline]);

  useEffect(() => {
    if (!status) return undefined;
    if (isIOS) AccessibilityInfo.announceForAccessibility(t(`connectivity.${status}`, lang));
    const timer = setTimeout(() => setStatus(null), status === "offline" ? OFFLINE_VISIBLE_MS : RESTORED_VISIBLE_MS);
    return () => clearTimeout(timer);
  }, [status, lang]);

  useEffect(() => {
    if (status) setMounted(true);
    const animation = reduceMotion
      ? Animated.timing(presence, { toValue: status ? 1 : 0, duration: 0, useNativeDriver })
      : status
        ? Animated.spring(presence, { toValue: 1, stiffness: 320, damping: 26, mass: 0.9, useNativeDriver })
        : Animated.timing(presence, { toValue: 0, duration: 200, easing: Easing.in(Easing.cubic), useNativeDriver });
    animation.start(({ finished }) => {
      if (finished && !status) setMounted(false);
    });
    return () => animation.stop();
  }, [status, reduceMotion, presence]);

  useEffect(() => {
    const previous = previousStatus.current;
    previousStatus.current = status;
    // Still on screen from the outage: the capsule bumps instead of sliding in again.
    if (status !== "restored" || previous !== "offline" || reduceMotion) return undefined;
    const animation = Animated.sequence([
      Animated.timing(pulse, { toValue: 1.06, duration: 120, easing: Easing.out(Easing.quad), useNativeDriver }),
      Animated.spring(pulse, { toValue: 1, stiffness: 300, damping: 14, useNativeDriver }),
    ]);
    animation.start();
    return () => animation.stop();
  }, [status, reduceMotion, pulse]);

  if (!hasUser || !mounted || !shownStatus.current) return null;

  const offline = shownStatus.current === "offline";
  const label = t(offline ? "connectivity.offline" : "connectivity.restored", lang);
  const Icon = offline ? WifiSlash : WifiHigh;
  const dark = colorScheme === "dark";
  // Android and web follow the Material snackbar: an inverse surface that stands out in either theme.
  const textColor = isIOS ? colors.textColor : dark ? "#16171A" : "#F4F5F7";
  const motion = {
    opacity: presence.interpolate({ inputRange: [0, 1], outputRange: [0, 1], extrapolate: "clamp" }),
    transform: [
      { translateY: presence.interpolate({ inputRange: [0, 1], outputRange: [-24, 0] }) },
      { scale: Animated.multiply(pulse, presence.interpolate({ inputRange: [0, 1], outputRange: [0.92, 1] })) },
    ],
  };
  const content = (
    <Pressable
      onPress={() => setStatus(null)}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={t("common.close", lang)}
      style={styles.content}
    >
      <View style={[styles.badge, { backgroundColor: offline ? colors.dangerFill : RESTORED_BADGE }]}>
        <Icon size={17} color="#FFFFFF" weight="bold" />
      </View>
      <Text numberOfLines={2} style={[styles.label, { color: textColor }]}>{label}</Text>
    </Pressable>
  );

  return (
    <View style={[styles.dock, { top: insets.top + 8 }]}>
      <Animated.View
        accessibilityLiveRegion="polite"
        role={Platform.OS === "web" ? "status" : undefined}
        style={[styles.toast, motion, { pointerEvents: status ? "auto" : "none" }]}
      >
        {isIOS ? (
          <AppGlass variant="chrome" borderRadius={RADIUS.pill} elevated allowNativeGlass={false} themeColors={colors}>
            {content}
          </AppGlass>
        ) : (
          <View style={[styles.surface, { backgroundColor: dark ? "#E8E9ED" : "#232428" }]}>{content}</View>
        )}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  dock: { position: "absolute", left: 16, right: 16, alignItems: "center", zIndex: 900, pointerEvents: "box-none" },
  toast: { maxWidth: 420 },
  surface: {
    borderRadius: RADIUS.pill,
    ...Platform.select({ web: { boxShadow: SHADOW.popover.web }, default: SHADOW.popover.native }),
  },
  content: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 6,
    paddingLeft: 6,
    paddingRight: 18,
  },
  badge: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  label: { ...TYPE.label, flexShrink: 1 },
});
