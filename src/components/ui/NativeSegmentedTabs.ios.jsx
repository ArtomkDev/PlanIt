import React from "react";
import { StyleSheet, View } from "react-native";
import tinycolor from "tinycolor2";
import { isIOSLiquidGlassRuntimeSupported } from "../../utils/iosGlass";
import loadSwiftUI from "../../utils/swiftUI";

export const isNativeSegmentedTabsAvailable = () => isIOSLiquidGlassRuntimeSupported() && Boolean(loadSwiftUI());

export default function NativeSegmentedTabs({ tabs, activeTab, onTabPress, themeColors, size, style }) {
  const { Host, Picker, Text, modifiers } = loadSwiftUI();
  const { pickerStyle, tag, controlSize, accessibilityLabel } = modifiers;
  const toolbar = size === "toolbar";
  const selected = tabs.find(tab => tab.id === activeTab);

  // Segments hold text only, so a count follows its label.
  // SwiftUI tracks the drag across segments where the JS responder system cannot see it,
  // so the wrapper keeps the touch from parents such as the notification drawer's swipe.
  return (
    <View
      style={[styles.host, toolbar && styles.toolbar, style]}
      onStartShouldSetResponder={() => true}
      onResponderTerminationRequest={() => false}
    >
      <Host
        matchContents={{ vertical: true }}
        ignoreSafeArea="all"
        colorScheme={tinycolor(themeColors.backgroundColor).isDark() ? "dark" : "light"}
      >
        <Picker
          selection={selected ? String(selected.id) : null}
          onSelectionChange={(value) => {
            const tab = tabs.find(item => String(item.id) === value);
            if (tab) onTabPress(tab.id);
          }}
          modifiers={[pickerStyle("segmented"), controlSize(toolbar ? "regular" : "large")]}
        >
          {tabs.map(tab => (
            <Text
              key={String(tab.id)}
              modifiers={[tag(String(tab.id)), ...(tab.accessibilityLabel ? [accessibilityLabel(tab.accessibilityLabel)] : [])]}
            >
              {tab.count == null ? tab.label : `${tab.label} ${tab.count}`}
            </Text>
          ))}
        </Picker>
      </Host>
    </View>
  );
}

const styles = StyleSheet.create({
  host: {
    marginBottom: 16,
  },
  toolbar: {
    marginBottom: 0,
  },
});
