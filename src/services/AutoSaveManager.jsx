import React, { useEffect, useRef, useState } from "react";
import { Animated, Platform, StyleSheet } from "react-native";
import { getTextOnAccent } from "../config/themes";
import { useScheduleData, useScheduleSync } from "../context/ScheduleProvider";
import useAppTheme from "../hooks/useAppTheme";
import useReducedMotionPreference from "../hooks/useReducedMotionPreference";
import { t } from "../utils/i18n";

const RECOVERY_BACKGROUND = "#34C759";
const RECOVERY_TEXT = getTextOnAccent(RECOVERY_BACKGROUND);

export default function AutoSaveManager() {
  const { isOnline } = useScheduleSync();
  const { user, lang } = useScheduleData();
  const { colors } = useAppTheme();
  const reduceMotion = useReducedMotionPreference();
  const [banner, setBanner] = useState(null);
  const prevOnlineRef = useRef(isOnline);
  const heightAnim = useRef(new Animated.Value(0)).current;
  const textOpacityAnim = useRef(new Animated.Value(0)).current;
  const hasUser = Boolean(user);

  useEffect(() => {
    if (!hasUser) {
      setBanner(null);
    } else if (!isOnline || prevOnlineRef.current === false) {
      setBanner({ online: isOnline, expanded: true });
    }
    prevOnlineRef.current = isOnline;
  }, [hasUser, isOnline]);

  useEffect(() => {
    if (!banner) {
      heightAnim.setValue(0);
      textOpacityAnim.setValue(0);
      return undefined;
    }
    let active = true;
    let timeout;
    const { expanded, online } = banner;
    const height = expanded ? 64 : online ? 0 : 6;
    const opacity = expanded ? 1 : 0;
    const scheduleCollapse = () => {
      if (active && expanded) {
        timeout = setTimeout(() => setBanner({ online, expanded: false }), 4000);
      }
    };

    if (reduceMotion) {
      heightAnim.setValue(height);
      textOpacityAnim.setValue(opacity);
      scheduleCollapse();
    } else {
      Animated.parallel([
        Animated.timing(heightAnim, { toValue: height, duration: 300, useNativeDriver: false }),
        Animated.timing(textOpacityAnim, { toValue: opacity, duration: 300, useNativeDriver: false }),
      ]).start(({ finished }) => { if (finished) scheduleCollapse(); });
    }

    return () => {
      active = false;
      heightAnim.stopAnimation();
      textOpacityAnim.stopAnimation();
      clearTimeout(timeout);
    };
  }, [banner, reduceMotion, heightAnim, textOpacityAnim]);

  const dynamicPaddingTop = heightAnim.interpolate({
    inputRange: [0, 6, 64],
    outputRange: [0, 0, 16]
  });

  if (!user) return null;

  return (
    <Animated.View
      accessibilityLiveRegion="polite"
      role={Platform.OS === "web" ? "status" : undefined}
      style={[
        styles.container, 
        { 
          height: heightAnim, 
          backgroundColor: banner?.online ? RECOVERY_BACKGROUND : colors.dangerFill,
          paddingTop: dynamicPaddingTop,
        }
      ]}
    >
      <Animated.Text
        accessibilityElementsHidden={!banner?.expanded}
        importantForAccessibility={banner?.expanded ? "auto" : "no-hide-descendants"}
        aria-hidden={!banner?.expanded}
        style={[styles.text, { opacity: textOpacityAnim, color: banner?.online ? RECOVERY_TEXT : colors.onDanger }]}
      >
        {banner && t(banner.online ? "autosave.internet_restored" : "autosave.no_internet", lang)}
      </Animated.Text>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: "100%",
    alignItems: "center",
    justifyContent: "flex-start",
    overflow: "hidden",
  },
  text: {
    fontSize: 13,
    fontWeight: "700",
    textAlign: "center",
  },
});
