import React from 'react';
import { Platform } from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import { useTimeFormat } from '../../context/TimeFormatContext';
import useAppTheme from '../../hooks/useAppTheme';

export default function AppDateTimePicker(props) {
  const clock = useTimeFormat();
  const { colors, colorScheme } = useAppTheme();
  const timeProps = props.mode !== 'time' ? {} : Platform.OS === 'ios'
    ? { locale: clock.is24Hour ? 'en-GB' : 'en-US' }
    : { is24Hour: clock.is24Hour };
  const themeProps = Platform.OS === 'android' ? {
    // AppCompat.DayNight does not supply the attributes required by Material3 pickers.
    design: 'default',
    positiveButton: { ...props.positiveButton, textColor: colors.accentColor },
    negativeButton: { ...props.negativeButton, textColor: colors.textColor2 },
  } : {
    themeVariant: colorScheme,
    textColor: colors.textColor,
    accentColor: colors.accentColor,
  };
  return <DateTimePicker {...props} {...timeProps} {...themeProps} />;
}
