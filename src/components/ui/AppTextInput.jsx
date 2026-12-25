import React, { forwardRef } from 'react';
import { Platform, TextInput } from 'react-native';
import { useBottomSheetSurface } from '../../context/BottomSheetSurfaceContext';
import useAppTheme from '../../hooks/useAppTheme';

const FIELD_GAP = 16;

// iOS keeps the scroll offset when a scroll view gets shorter, which can leave the field being typed in below its
// bottom edge. Android scrolls a focused field back into view on its own.
export const revealFocusedField = (scroll, offset, viewportHeight) => {
  const field = TextInput.State.currentlyFocusedInput();
  const content = scroll?.getInnerViewRef();
  if (!field || !content) return;
  field.measureLayout(content, (left, top, width, height) => {
    const y = top + height + FIELD_GAP - viewportHeight;
    if (y > offset) scroll.scrollTo({ y, animated: false });
  }, () => {});
};

let cachedSheetTextInput;
const getBottomSheetTextInput = () => {
  if (cachedSheetTextInput === undefined) {
    try {
      cachedSheetTextInput = require('@gorhom/bottom-sheet').BottomSheetTextInput || null;
    } catch {
      cachedSheetTextInput = null;
    }
  }
  return cachedSheetTextInput;
};

export default forwardRef(function AppTextInput({ style, ...props }, ref) {
  const { colors, colorScheme } = useAppTheme();
  const { presentation } = useBottomSheetSurface();
  const InputComponent = Platform.OS !== 'web' && presentation === 'sheet'
    ? (getBottomSheetTextInput() || TextInput)
    : TextInput;

  return <InputComponent ref={ref}
    keyboardAppearance={colorScheme}
    placeholderTextColor={colors.textColor2}
    selectionColor={colors.accentColor + '66'}
    cursorColor={colors.accentColor}
    selectionHandleColor={colors.accentColor}
    {...props}
    style={[{ color: colors.textColor }, style]} />;
});
