import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import SelectionButton from '../../../../components/ui/SelectionButton';
import { RADIUS, SPACE, TYPE } from '../../../../config/uiTokens';

export function Choice({ label, values, selected, option, colors, onSelect }) {
  return <View style={styles.choice}>
    <Text style={[TYPE.label, { color: colors.textColor }]}>{label}</Text>
    <View style={styles.options}>
      {values.map(value => {
        const checked = selected === value;
        return <SelectionButton key={value} accessibilityRole="radio" accessibilityLabel={label + ', ' + option(value)}
          accessibilityState={{ checked, selected: checked }} aria-checked={checked}
          onPress={() => { if (!checked) onSelect(value); }}
          style={[styles.option, {
            borderColor: checked ? colors.accentTextColor : colors.borderColor,
            backgroundColor: checked ? colors.accentSoft : colors.backgroundColor,
          }]}>
          <Text numberOfLines={1} style={[TYPE.caption, styles.center, { color: checked ? colors.accentTextColor : colors.textColor }]}>
            {option(value)}</Text>
        </SelectionButton>;
      })}
    </View>
  </View>;
}

export function ChoicePanel({ colors, children }) {
  return <View style={[styles.panel, { backgroundColor: colors.backgroundColor2, borderColor: colors.borderColor }]}>{children}</View>;
}

const styles = StyleSheet.create({
  panel: { gap: SPACE.lg, padding: SPACE.lg, borderRadius: RADIUS.surface, borderWidth: StyleSheet.hairlineWidth },
  choice: { gap: SPACE.sm },
  options: { flexDirection: 'row', gap: SPACE.sm },
  option: { flex: 1, minWidth: 0, paddingHorizontal: SPACE.xs, minHeight: 40, borderWidth: 1, borderRadius: RADIUS.control, justifyContent: 'center' },
  center: { textAlign: 'center' },
});
