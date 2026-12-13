// Only iOS has the system segmented control with Liquid Glass; other platforms draw TabSwitcher.
export const isNativeSegmentedTabsAvailable = () => false;

export default function NativeSegmentedTabs() {
  return null;
}
