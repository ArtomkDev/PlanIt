import { Dimensions, Platform, useWindowDimensions } from 'react-native';
import { useSafeAreaFrame } from 'react-native-safe-area-context';
import { getWindowClass, isLargeScreenDevice, SHORT_WINDOW_HEIGHT } from '../config/layoutMetrics';

// Android reports a new window size and its insets as two events. The safe area carries both,
// so a rotation lays the screens out once instead of twice.
const useWindowSize = Platform.OS === 'android' ? useSafeAreaFrame : useWindowDimensions;

export default function useWindowClass() {
  const { width, height } = useWindowSize();
  const windowClass = getWindowClass(width);
  const screen = Dimensions.get('screen');

  return {
    width,
    height,
    windowClass,
    isCompact: windowClass === 'compact',
    isShort: height < SHORT_WINDOW_HEIGHT,
    supportsWideLayout: isLargeScreenDevice({
      platform: Platform.OS,
      isPad: Platform.isPad,
      screenWidth: screen?.width,
      screenHeight: screen?.height,
    }),
  };
}
