import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { getLocale } from '../../../utils/i18n';

export default function DiagnosticLog({ entries, colors, empty, lang }) {
  const date = lang && new Intl.DateTimeFormat(getLocale(lang), { dateStyle: 'medium', timeStyle: 'medium' });
  return <View style={[styles.log, { backgroundColor: colors.backgroundColor2, borderRadius: colors.radius ?? 12 }]}>
    {!entries.length && <Text style={[styles.message, { color: colors.textColor2 }]}>{empty}</Text>}
    {entries.slice().reverse().map(({ id, at, level, message }, index) => (
      <View key={id ?? index}>
        <Text style={[styles.meta, { color: level === 'error' ? colors.dangerColor : colors.textColor2 }]}>
          {(date ? date.format(at) : new Date(at).toTimeString().slice(0, 8)) + ' ' + level}
        </Text>
        <Text selectable style={[styles.message, { color: colors.textColor }]}>{message}</Text>
      </View>
    ))}
  </View>;
}

const styles = StyleSheet.create({
  log: { padding: 16, gap: 12 },
  meta: { fontSize: 12, fontVariant: ['tabular-nums'] },
  message: { fontSize: 13, lineHeight: 18, userSelect: 'text', overflowWrap: 'anywhere' },
});
