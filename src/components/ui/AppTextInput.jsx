import React, { forwardRef } from 'react';
import { Platform, TextInput } from 'react-native';
import { useBottomSheetSurface } from '../../context/BottomSheetSurfaceContext';
import useAppTheme from '../../hooks/useAppTheme';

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
