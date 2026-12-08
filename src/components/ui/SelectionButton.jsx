import React, { forwardRef } from 'react';
import { Platform, Pressable } from 'react-native';

export const isSelectionRole = role => role === 'checkbox' || role === 'radio' || role === 'switch' || role === 'menuitem' || role === 'tab';

export default forwardRef(function SelectionButton({ onPress, onKeyDown, disabled, style, accessibilityRole = 'checkbox', ...props }, ref) {
  const handleKeyDown = (event) => {
    onKeyDown?.(event);
    if (event.key !== ' ' || event.defaultPrevented || disabled) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) onPress?.(event);
  };

  return <Pressable {...props} ref={ref} accessibilityRole={accessibilityRole} disabled={disabled} onPress={onPress}
    {...(Platform.OS === 'web' ? { onKeyDown: handleKeyDown } : {})}
    style={typeof style === 'function' ? style : ({ pressed }) => [style, pressed && { opacity: 0.7 }]} />;
});
