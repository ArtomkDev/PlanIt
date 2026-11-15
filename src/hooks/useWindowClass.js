import { Dimensions, Platform, useWindowDimensions } from 'react-native';
import { getWindowClass, isLargeScreenDevice, SHORT_WINDOW_HEIGHT } from '../config/layoutMetrics';

export default function useWindowClass() {
  const { width, height } = useWindowDimensions();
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
