import React from 'react';
import { Text } from 'react-native';
import { CheckCircle, CircleIcon } from 'phosphor-react-native';
import SettingsGroup from '../../../components/ui/SettingsKit/SettingsGroup';
import SettingsRow from '../../../components/ui/SettingsKit/SettingsRow';
import { t } from '../../../utils/i18n';

export default function LessonScopeSelector({ weekNumber, weeks, scope, onChange, themeColors, lang }) {
  const choices = [
    { id: 'week', label: t('schedule.scope.week', lang, { week: weekNumber }) },
    ...(weeks.length > 1 ? [{ id: 'series', label: t('schedule.scope.series', lang, { weeks: weeks.join(', ') }) }] : []),
  ];
  return <SettingsGroup title={t('schedule.scope.title', lang)} themeColors={themeColors}>
    {choices.map(choice => {
      const checked = scope === choice.id;
      const Icon = checked ? CheckCircle : CircleIcon;
      return <SettingsRow key={choice.id} label={choice.label} themeColors={themeColors} showCaret={false}
        accessibilityRole="radio" accessibilityState={{ checked }} aria-checked={checked}
        onPress={() => onChange(choice.id)} rightContent={<Icon size={22} weight={checked ? 'fill' : 'regular'} color={checked ? themeColors.accentTextColor : themeColors.textColor2} />} />;
    })}
    <Text style={{ color: themeColors.textColor2, fontSize: 13, lineHeight: 19, padding: 16 }}>{t('schedule.scope.cycle_hint', lang)}</Text>
  </SettingsGroup>;
}
