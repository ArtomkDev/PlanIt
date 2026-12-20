import React, { useLayoutEffect, useState, useSyncExternalStore } from "react";
import { StyleSheet, View } from "react-native";
import { useNavigation } from "@react-navigation/native";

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
export const pendingTabAccessory = () => <View style={styles.fill} />;

// A tab switch shows the next tab's controls at once. UIKit animates only when a screen adds or removes its row.
function StoredContent({ store }) {
  const content = useSyncExternalStore(store.subscribe, store.get);
  return <View style={styles.fill}>{content}</View>;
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
