import { useCallback, useEffect, useRef, useState } from 'react';
import { Dimensions, Keyboard, Platform } from 'react-native';

// How much of the window the keyboard covers. With Prefer Cross-Fade Transitions, iOS can report screenY as 0.
export const getKeyboardInset = ({ screenY, height }) => (
  screenY ? Math.max(0, Dimensions.get('window').height - screenY) : height
);

// How much of a view the keyboard covers. The Android app is edge to edge: the system draws the keyboard over the
// window without resizing it. The view's own bottom edge is measured there, so a view that ends higher gets less.
export default function useKeyboardInset(enabled = true) {
  const ref = useRef(null);
  const [inset, setInset] = useState(0);
  const [visible, setVisible] = useState(() => Keyboard.isVisible());
  const measure = useCallback(() => {
    const keyboard = Keyboard.metrics();
    const bottom = ref.current?.getBoundingClientRect().bottom;
    setInset(keyboard && bottom ? Math.max(0, bottom - keyboard.screenY) : 0);
  }, []);

  useEffect(() => {
    if (!enabled || Platform.OS === 'web') return undefined;
    const ios = Platform.OS === 'ios';
    const show = Keyboard.addListener(ios ? 'keyboardWillShow' : 'keyboardDidShow', event => {
      if (ios) {
        Keyboard.scheduleLayoutAnimation(event);
        setInset(getKeyboardInset(event.endCoordinates));
      } else {
        measure();
      }
      setVisible(true);
    });
    const hide = Keyboard.addListener(ios ? 'keyboardWillHide' : 'keyboardDidHide', event => {
      if (ios) Keyboard.scheduleLayoutAnimation(event);
      setInset(0);
      setVisible(false);
    });
    return () => { show.remove(); hide.remove(); };
  }, [enabled, measure]);

  return { ref, inset, visible, onLayout: Platform.OS === 'android' ? measure : undefined };
}
