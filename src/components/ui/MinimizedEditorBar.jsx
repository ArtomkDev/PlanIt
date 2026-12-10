import React, { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import { Animated, Easing, Platform, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { CheckCircle, XCircle } from "phosphor-react-native";
import AppBlur from "./AppBlur";

const isIOS = Platform.OS === "ios";
const useNativeDriver = Platform.OS !== "web";

export default forwardRef(function MinimizedEditorBar({
  title, subtitle, icon: Icon, themeColors, reduceMotion, spring = false, bottomInset = 0,
  onExpand, onClose, closeLabel, onSave, saveLabel,
}, ref) {
  const progress = useRef(new Animated.Value(0)).current;
  const animationRef = useRef(null);

  useEffect(() => {
    if (reduceMotion) {
      progress.setValue(1);
    } else {
      const animation = spring
        ? Animated.spring(progress, { toValue: 1, stiffness: 300, damping: 20, useNativeDriver })
        : Animated.timing(progress, { toValue: 1, duration: 160, easing: Easing.out(Easing.quad), useNativeDriver });
      animationRef.current = animation;
      animation.start();
    }
    return () => {
      const animation = animationRef.current;
      animationRef.current = null;
      animation?.stop();
    };
  }, [progress, reduceMotion, spring]);

  useImperativeHandle(ref, () => ({
    dismiss(onDismiss) {
      animationRef.current?.stop();
      if (reduceMotion) {
        progress.setValue(0);
        onDismiss();
        return;
      }

      const animation = Animated.timing(progress, { toValue: 0, duration: 120, useNativeDriver });
      animationRef.current = animation;
      animation.start(({ finished }) => {
        if (finished && animationRef.current === animation) onDismiss();
      });
    },
  }), [progress, reduceMotion]);

  const AppGlass = isIOS ? require("./AppGlass").default : null;
  return (
    <View style={[styles.overlay, { bottom: 16 + bottomInset }]} pointerEvents="box-none">
      <Animated.View style={[styles.bar, {
        borderColor: themeColors.borderColor,
        opacity: progress,
        transform: [
          { translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [40, 0] }) },
          { scale: progress.interpolate({ inputRange: [0, 1], outputRange: [spring ? 0.85 : 0.98, 1] }) },
        ],
      }]}>
        {isIOS ? (
          <AppGlass variant="chrome" borderRadius={30} elevated allowNativeGlass={false} showSpecular
            themeColors={themeColors} style={StyleSheet.absoluteFill} pointerEvents="none"
            accessible={false} accessibilityElementsHidden />
        ) : (
          <View style={[StyleSheet.absoluteFill, styles.blur]}>
            <AppBlur style={StyleSheet.absoluteFill} intensity={80} />
          </View>
        )}
        <TouchableOpacity style={styles.content} onPress={onExpand} activeOpacity={0.7}
          accessibilityRole="button" accessibilityLabel={title + ": " + subtitle}>
          <View style={[styles.icon, { backgroundColor: themeColors.accentColor + "20" }]}>
            <Icon size={18} color={themeColors.accentTextColor} weight="bold" />
          </View>
          <View style={styles.text}>
            <Text style={[styles.title, { color: themeColors.textColor }]} numberOfLines={1}>{title}</Text>
            <Text style={[styles.subtitle, { color: themeColors.textColor2 }]} numberOfLines={1}>{subtitle}</Text>
          </View>
        </TouchableOpacity>
        <View style={styles.actions}>
          {onSave && (
            <TouchableOpacity onPress={onSave} style={styles.action} accessibilityRole="button" accessibilityLabel={saveLabel}>
              <CheckCircle size={30} color={themeColors.accentTextColor} weight="fill" />
            </TouchableOpacity>
          )}
          <TouchableOpacity onPress={onClose} style={[styles.action, onSave && styles.closeAfterSave]}
            accessibilityRole="button" accessibilityLabel={closeLabel}>
            <XCircle size={30} color={themeColors.accentTextColor} weight="fill" />
          </TouchableOpacity>
        </View>
      </Animated.View>
    </View>
  );
});

const styles = StyleSheet.create({
  overlay: { position: "absolute", left: 16, right: 88, zIndex: 999 },
  bar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    padding: 6,
    paddingLeft: 8,
    borderRadius: 30,
    backgroundColor: "transparent",
    height: 60,
    ...Platform.select({
      ios: { borderCurve: "continuous" },
      web: { borderWidth: 1, boxShadow: "0px 4px 12px rgba(0,0,0,0.15)" },
      default: {
        borderWidth: 1,
        shadowColor: "#000",
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.15,
        shadowRadius: 8,
        elevation: 8,
      },
    }),
  },
  blur: { borderRadius: 28, overflow: "hidden" },
  content: { flex: 1, flexDirection: "row", alignItems: "center", zIndex: 10 },
  icon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 8,
  },
  text: { flex: 1, paddingRight: 5 },
  title: { fontSize: 13, fontWeight: "600", marginBottom: 2 },
  subtitle: { fontSize: 11 },
  actions: { flexDirection: "row", alignItems: "center", paddingRight: 4, zIndex: 10 },
  action: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  closeAfterSave: { marginLeft: 2 },
});
