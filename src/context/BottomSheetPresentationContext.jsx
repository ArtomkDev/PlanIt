import React, { createContext, useCallback, useContext, useMemo, useRef, useState } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { StatusBar } from "expo-status-bar";
import { BottomSheetModalProvider } from "@gorhom/bottom-sheet";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Animated, { useAnimatedStyle } from "react-native-reanimated";
import { getSheetBackdropTop } from "../config/layoutMetrics";
import useReducedMotionPreference from "../hooks/useReducedMotionPreference";
import useWindowClass from "../hooks/useWindowClass";

const BottomSheetPresentationContext = createContext(null);
const SCENE_SCALE_DELTA = 0.06;
const SCENE_BORDER_RADIUS = 28;

export function BottomSheetPresentationProvider({ children }) {
  const [sheets, setSheets] = useState([]);
  const [stageHeight, setStageHeight] = useState(0);
  const sheetsRef = useRef([]);
  const reduceMotion = useReducedMotionPreference();
  const insets = useSafeAreaInsets();
  const { height: windowHeight, isCompact, isShort, supportsWideLayout } = useWindowClass();
  const usesDialogs = supportsWideLayout && !isCompact && !isShort;

  const registerSheet = useCallback((id, animatedIndex) => {
    const next = [...sheetsRef.current.filter((sheet) => sheet.id !== id), { id, animatedIndex }];
    sheetsRef.current = next;
    setSheets(next);
  }, []);

  const unregisterSheet = useCallback((id) => {
    if (!sheetsRef.current.some((sheet) => sheet.id === id)) return;
    const next = sheetsRef.current.filter((sheet) => sheet.id !== id);
    sheetsRef.current = next;
    setSheets(next);
  }, []);

  const isTopSheet = useCallback((id) => (
    sheetsRef.current[sheetsRef.current.length - 1]?.id === id
  ), []);

  const value = useMemo(() => ({ registerSheet, unregisterSheet, isTopSheet, insets, hasPresentedSheets: sheets.length > 0, usesDialogs }), [
    registerSheet, unregisterSheet, isTopSheet, insets, sheets.length, usesDialogs,
  ]);

  const effectiveStageHeight = stageHeight > 0 ? stageHeight : windowHeight;
  const targetBackdropTop = getSheetBackdropTop(insets.top, effectiveStageHeight);
  // Center-origin scaling moves the top edge down by (stageHeight * scaleDelta) / 2.
  // Offset translateY so the top edge always lands cleanly below each device's status bar / cutout.
  const targetTranslateY = targetBackdropTop - (effectiveStageHeight * SCENE_SCALE_DELTA) / 2;

  const sceneStyle = useAnimatedStyle(() => {
    let progress = 0;
    for (const sheet of sheets) {
      progress = Math.max(progress, Math.min(1, Math.max(0, sheet.animatedIndex.value + 1)));
    }
    if (reduceMotion || usesDialogs) progress = 0;
    return {
      borderRadius: SCENE_BORDER_RADIUS * progress,
      transform: [
        { translateY: targetTranslateY * progress },
        { scale: 1 - SCENE_SCALE_DELTA * progress },
      ],
    };
  });

  const handleStageLayout = useCallback((event) => {
    const measured = Math.round(event?.nativeEvent?.layout?.height || 0);
    if (measured > 0 && Math.abs(measured - stageHeight) > 1) {
      setStageHeight(measured);
    }
  }, [stageHeight]);

  const showLightStatusBar = Platform.OS !== "web" && sheets.length > 0 && !usesDialogs && !reduceMotion;

  return (
    <BottomSheetPresentationContext.Provider value={value}>
      <View style={styles.stage} onLayout={handleStageLayout}>
        {showLightStatusBar && <StatusBar style="light" />}
        <BottomSheetModalProvider>
          {/* The portal host stays outside the transformed scene so sheets retain full-screen coordinates. */}
          <Animated.View
            style={[styles.scene, sceneStyle]}
            pointerEvents={sheets.length ? "none" : "auto"}
            {...(Platform.OS === "web" ? { inert: sheets.length > 0 } : {})}
            accessibilityElementsHidden={sheets.length > 0}
            importantForAccessibility={sheets.length ? "no-hide-descendants" : "auto"}
          >
            {children}
          </Animated.View>
        </BottomSheetModalProvider>
      </View>
    </BottomSheetPresentationContext.Provider>
  );
}

export function usePresentationInsets() {
  return useContext(BottomSheetPresentationContext)?.insets;
}

export function useBottomSheetPresentation() {
  const context = useContext(BottomSheetPresentationContext);
  if (!context) throw new Error("BottomSheet requires BottomSheetPresentationProvider");
  return context;
}

const styles = StyleSheet.create({
  stage: { flex: 1, backgroundColor: "#000" },
  scene: { flex: 1, overflow: "hidden" },
});
