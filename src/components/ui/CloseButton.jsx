import React from 'react';
import { Platform, StyleSheet, Text } from 'react-native';
import { X } from 'phosphor-react-native';
import IconButton from './IconButton';
import { useScheduleData } from '../../context/ScheduleProvider';
import { t } from '../../utils/i18n';

// `showEscHint` labels the key under the icon on the web, where the surrounding dialog closes on Escape.
const CloseButton = React.forwardRef(function CloseButton({
  themeColors, accessibilityLabel, showEscHint = false, variant, size, hitSlop, ...rest
}, ref) {
  const { lang } = useScheduleData();
  const hint = showEscHint && Platform.OS === 'web';
  const isIos = Platform.OS === 'ios';
  const resolvedVariant = variant ?? (isIos ? 'glass' : 'plain');
  const resolvedSize = size ?? (isIos ? 38 : undefined);
  const resolvedHitSlop = hitSlop ?? (isIos ? 4 : undefined);
  return (
    <IconButton
      {...rest}
      ref={ref}
      variant={resolvedVariant}
      size={resolvedSize}
      hitSlop={resolvedHitSlop}
      icon={X}
      iconSize={18}
      iconWeight="bold"
      themeColors={themeColors}
      accessibilityLabel={accessibilityLabel || t('common.close', lang)}
      aria-keyshortcuts={hint ? 'Escape' : undefined}
    >
      {hint && <Text style={[styles.hint, { color: themeColors.textColor2 }]}>Esc</Text>}
    </IconButton>
  );
});

export default CloseButton;

const styles = StyleSheet.create({
  hint: { fontSize: 10, lineHeight: 12 },
});
