import React, { createContext, useContext, useLayoutEffect, useState, useSyncExternalStore } from "react";
import { Animated, StyleSheet, View } from "react-native";
import { useNavigation } from "@react-navigation/native";
import { DURATION } from "../../config/motion";

export const AccessoryMotionContext = createContext(true);

const createContentStore = () => {
  let content = null;
  const listeners = new Set();
  return {
    get: () => content,
    set(next) {
      content = next;
      listeners.forEach(listener => listener());
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
};

// A lazy tab can be selected before its screen has loaded. Keep UIKit's accessory mounted during that gap.
const pending = createContentStore();
export const pendingTabAccessory = () => <StoredContent store={pending} />;

function StoredContent({ store }) {
  const animate = useContext(AccessoryMotionContext);
  const waiting = store === pending;
  const [current, setCurrent] = useState(store);
  const [outgoing, setOutgoing] = useState(null);
  const [opacity] = useState(() => new Animated.Value(1));
  const content = useSyncExternalStore(current.subscribe, current.get);

  // Retain the last row until the next tab registers its controls. Edits within a row never restart the fade.
  if (!waiting && current !== store) {
    setOutgoing(animate ? content : null);
    setCurrent(store);
  }

  useLayoutEffect(() => {
    if (!outgoing) return;
    if (!animate) {
      setOutgoing(null);
      return;
    }
    opacity.setValue(0);
    const fade = Animated.timing(opacity, { toValue: 1, duration: DURATION.base, useNativeDriver: true });
    let active = true;
    fade.start(({ finished }) => {
      if (active && finished) setOutgoing(null);
    });
    return () => {
      active = false;
      fade.stop();
      opacity.setValue(1);
    };
  }, [animate, opacity, outgoing]);

  return (
    <View style={styles.fill}>
      {outgoing && (
        <Animated.View pointerEvents="none" accessibilityElementsHidden
          style={[StyleSheet.absoluteFill, { opacity: Animated.subtract(1, opacity) }]}>
          {outgoing}
        </Animated.View>
      )}
      <Animated.View style={[styles.fill, { opacity }]} pointerEvents={waiting ? "none" : "auto"}
        accessibilityElementsHidden={waiting}>
        {content}
      </Animated.View>
    </View>
  );
}

// Keep the navigation option stable while the active screen updates the accessory contents.
export default function NativeTabBarAccessory({ children, reserveOnBlur = false }) {
  const navigation = useNavigation();
  const [store] = useState(createContentStore);
  const visible = !!children;

  useLayoutEffect(() => {
    store.set(children);
  }, [children, store]);

  useLayoutEffect(() => {
    navigation.setOptions({ bottomAccessory: visible ? () => <StoredContent store={store} /> : undefined });
    return () => navigation.setOptions({ bottomAccessory: reserveOnBlur ? pendingTabAccessory : undefined });
  }, [navigation, reserveOnBlur, store, visible]);

  return null;
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
