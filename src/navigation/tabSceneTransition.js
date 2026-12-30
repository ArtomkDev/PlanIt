import { Easing } from 'react-native';
import { CURVES, DURATION } from '../config/motion';

const SHIFT = 12;

// The focused tab is drawn above the one it replaces. It is opaque by the middle of the transition and the
// leaving tab fades only after that, so the background never shows through between the two.
// Over a background photo the tabs are see-through, so the leaving one fades out before the next fades in.
const createTabSceneTransition = (axis, overPhoto = false) => ({
  transitionSpec: {
    animation: 'timing',
    config: { duration: DURATION.slow, easing: Easing.bezier(...CURVES.standard) },
  },
  sceneStyleInterpolator: ({ current }) => ({
    sceneStyle: {
      opacity: overPhoto
        ? current.progress.interpolate({ inputRange: [-1, -0.5, 0, 0.5, 1], outputRange: [0, 0, 1, 0, 0] })
        : current.progress.interpolate({ inputRange: [-1, -0.5, 0.5, 1], outputRange: [0, 1, 1, 0] }),
      transform: [{
        [axis]: current.progress.interpolate({ inputRange: [-1, 0, 1], outputRange: [-SHIFT, 0, SHIFT] }),
      }],
    },
  }),
});

// Tabs follow the order of the bar they are picked from: across the bottom bar, down the sidebar.
export const BOTTOM_BAR_TAB_TRANSITION = createTabSceneTransition('translateX');
export const SIDEBAR_TAB_TRANSITION = createTabSceneTransition('translateY');
export const BOTTOM_BAR_PHOTO_TAB_TRANSITION = createTabSceneTransition('translateX', true);
export const SIDEBAR_PHOTO_TAB_TRANSITION = createTabSceneTransition('translateY', true);
