import React from "react";
import { StyleSheet, View } from "react-native";
import { PencilSimple } from "phosphor-react-native";
import IconButton from "../../../../../components/ui/IconButton";
import SettingsRow from "../../../../../components/ui/SettingsKit/SettingsRow";
import { useScheduleData } from "../../../../../context/ScheduleProvider";
import { t } from "../../../../../utils/i18n";

export default function SettingRow({ onEdit, ...props }) {
  const { lang } = useScheduleData();
  return <View style={styles.container}>
    <View style={styles.content}><SettingsRow {...props} valuePosition="below" /></View>
    {onEdit && <IconButton icon={PencilSimple} iconColor={props.themeColors.accentTextColor} themeColors={props.themeColors}
      accessibilityLabel={t('common.edit', lang) + ': ' + (props.value || props.label)} onPress={onEdit} style={styles.edit} />}
  </View>;
}
const styles = StyleSheet.create({
  container: { flexDirection: 'row', alignItems: 'center' },
  content: { flex: 1, minWidth: 0 },
  edit: { marginRight: 8 },
});
