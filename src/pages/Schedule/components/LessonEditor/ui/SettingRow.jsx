import React from "react";
import { PencilSimple } from "phosphor-react-native";
import IconButton from "../../../../../components/ui/IconButton";
import { useScheduleData } from "../../../../../context/ScheduleProvider";
import { t } from "../../../../../utils/i18n";

export default function SettingRowEditAction({ label, onPress, themeColors }) {
  const { lang } = useScheduleData();
  return (
    <IconButton icon={PencilSimple} iconColor={themeColors.accentTextColor} themeColors={themeColors}
      accessibilityLabel={t('common.edit', lang) + ': ' + label} onPress={onPress} />
  );
}
