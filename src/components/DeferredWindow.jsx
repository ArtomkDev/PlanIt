import React, { useContext, useDeferredValue, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { SafeAreaFrameContext, SafeAreaInsetsContext } from 'react-native-safe-area-context';

// Wraps content that stays mounted out of sight. When the window changes, for example on rotation, what is on
// the screen resizes first and this content follows, so the turn does not wait for pages nobody sees.
export default function DeferredWindow({ hidden, children }) {
  const insets = useContext(SafeAreaInsetsContext);
  const frame = useContext(SafeAreaFrameContext);
  const [size, setSize] = useState(null);
  const laterInsets = useDeferredValue(insets);
  const laterFrame = useDeferredValue(frame);
  const laterSize = useDeferredValue(size);
  const content = (
    <SafeAreaFrameContext.Provider value={hidden ? laterFrame : frame}>
      <SafeAreaInsetsContext.Provider value={hidden ? laterInsets : insets}>{children}</SafeAreaInsetsContext.Provider>
    </SafeAreaFrameContext.Provider>
  );
  if (Platform.OS !== 'android') return content;

  // Android lays out every mounted view before it draws the turned screen. Hidden content keeps its last size
  // through that pass. The size is always a width and a height: Yoga can keep the old height of a view that
  // switches from a fixed one to flex.
  const handleLayout = ({ nativeEvent: { layout: { width, height } } }) => setSize(current => (
    current?.width === width && current?.height === height ? current : { width, height }
  ));
  return (
    <View style={styles.place} onLayout={handleLayout}>
      <View style={[styles.content, hidden && laterSize]}>{content}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  place: { flex: 1 },
  content: { position: 'absolute', top: 0, left: 0, width: '100%', height: '100%' },
});
