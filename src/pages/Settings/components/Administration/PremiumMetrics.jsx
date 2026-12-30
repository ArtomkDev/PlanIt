import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { isAssistantDailyBudget, isMonthlyBudget } from '../../../../../shared/aiBudgetContract.cjs';
import TextInput from '../../../../components/ui/AppTextInput';
import SettingsGroup from '../../../../components/ui/SettingsKit/SettingsGroup';
import SettingsRow from '../../../../components/ui/SettingsKit/SettingsRow';
import { getLocale, t } from '../../../../utils/i18n';

const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 6 });
const usd = micros => dollars.format(micros / 1e6);
const fieldStyle = colors => ({
  minHeight: 44, paddingHorizontal: 10, borderRadius: 12, borderWidth: 1,
  color: colors.textColor, borderColor: colors.borderColor,
});

function CostProjection({ data, copy, row, themeColors, lang }) {
  const [amount, setAmount] = useState(lang === 'uk' ? '1,20' : '1.20');
  const budget = /^\d{1,3}([.,]\d{1,2})?$/.test(amount)
    ? Math.round(Number(amount.replace(',', '.')) * 100) * 10000 : null;
  const inconsistent = data.unmatchedCharges || data.billedMicros < 0;
  const average = !inconsistent && data.billedRequests > 0 ? data.billedMicros / data.billedRequests : null;
  const forecast = data.limits.premium;
  const alert = key => <Text accessibilityRole="alert" style={{ padding: 16, color: themeColors.dangerColor }}>
    {copy(key)}
  </Text>;
  return <SettingsGroup title={copy('projection')} themeColors={themeColors}>
    {row('monthly_guest', usd(data.limits.guest))}
    {row('monthly_free', usd(data.limits.free))}
    {row('monthly', usd(forecast))}
    <View style={{ padding: 16, gap: 6 }}>
      <Text style={{ color: themeColors.textColor }}>{copy('projection_budget')}</Text>
      <TextInput inputMode="decimal" autoComplete="off" value={amount} onChangeText={setAmount}
        accessibilityLabel={copy('projection_budget')} maxLength={6} style={fieldStyle(themeColors)} />
    </View>
    {budget === null ? alert('projection_invalid') : forecast > budget
      ? alert('projection_over') : row('remaining', usd(budget - forecast))}
    {row('sample', data.billedRequests + ' / ' + data.totals.live)}
    {inconsistent && alert('projection_mismatch')}
    {average !== null && row('average', usd(average))}
  </SettingsGroup>;
}

function Limits({ data, copy, button, themeColors, busy, lang }) {
  const [values, setValues] = useState(() => Object.fromEntries(
    Object.entries({ ...data.limits, dailyLimitMicros: data.dailyLimitMicros })
      .map(([key, micros]) => [key, String(micros / 1e6).replace('.', lang === 'uk' ? ',' : '.')])
  ));
  const limits = Object.fromEntries(Object.entries(values).map(([key, n]) => [key, Math.round(Number(n.replace(',', '.')) * 1e6)]));
  const valid = limits.guest <= limits.free && limits.free < limits.premium &&
    Object.entries(values).every(([key, n]) => /^\d{1,3}([.,]\d{1,6})?$/.test(n) &&
      (key === 'dailyLimitMicros' ? isAssistantDailyBudget(limits[key]) : isMonthlyBudget(limits[key])));
  return <View style={{ padding: 16, gap: 10 }}>
    {Object.entries(values).map(([key, value]) => <View key={key} style={{ gap: 4 }}>
      <Text style={{ color: themeColors.textColor2 }}>{copy('limit_' + key)}</Text>
      <TextInput inputMode="decimal" autoComplete="off" editable={!busy} value={value}
        accessibilityLabel={copy('limit_' + key)} maxLength={10}
        onChangeText={text => setValues(previous => ({ ...previous, [key]: text }))}
        style={fieldStyle(themeColors)} />
    </View>)}
    {!valid && <Text accessibilityRole="alert" style={{ color: themeColors.dangerColor }}>{copy('limit_range')}</Text>}
    {valid && limits.dailyLimitMicros === 0 &&
      <Text accessibilityRole="alert" style={{ color: themeColors.dangerColor }}>{copy('limit_zero')}</Text>}
    {button('setLimits', 'tinted', !valid, limits)}
  </View>;
}

export default function PremiumMetrics({ data, copy, button, themeColors, busy, lang }) {
  const row = (key, value) => <SettingsRow key={key} label={copy('metric_' + key)} desc={String(value)}
    themeColors={themeColors} showCaret={false} />;
  return <>
    <SettingsGroup title={copy('metrics')} themeColors={themeColors}>
      {data && ['active', 'trials', 'started', 'conversions', 'recent', 'failures']
        .map(key => data[key] != null && row(key, data[key]))}
      {data?.reconciliation && <>
        {row('last_check', new Date(data.reconciliation.checkedAt).toLocaleString(getLocale(lang)))}
        {row('check_errors', data.reconciliation.failures + ' / ' + data.reconciliation.checked)}
      </>}
    </SettingsGroup>
    {data && <>
      <SettingsGroup title={copy('usage_month')} themeColors={themeColors}>
        {['live', 'demo', 'guest', 'free', 'premium', 'successes', 'tasks', 'input', 'output', 'unknown']
          .map(key => row(key, data.totals[key]))}
        {row('estimate', usd(data.totals.estimatedMicros))}
        {row('billed', data.billedDays ? copy('billed_coverage', {
          cost: usd(data.billedMicros), count: data.billedDays,
        }) : copy('no_invoice'))}
      </SettingsGroup>
      <SettingsGroup title={copy('recognition_month')} themeColors={themeColors}>
        {row('recognition_requests', data.totals.recognitionRequests)}
        {row('unknown', data.totals.recognitionUnknown)}
        {row('estimate', usd(data.totals.recognitionEstimatedMicros))}
        {row('estimate_combined', usd(data.totals.estimatedMicros + data.totals.recognitionEstimatedMicros))}
      </SettingsGroup>
      <CostProjection {...{ data, copy, row, themeColors, lang }} />
      <SettingsGroup title={copy('budget')} themeColors={themeColors}>
        {row('spent', usd(data.spentMicros) + ' / ' + usd(data.dailyLimitMicros))}
        {data.dailyLimitMicros > 0 && data.spentMicros >= data.dailyLimitMicros * 0.8 && <Text accessibilityRole="alert"
          style={{ paddingHorizontal: 16, color: themeColors.dangerColor }}>{copy('budget_alert')}</Text>}
        <Limits key={JSON.stringify([data.limits, data.dailyLimitMicros])} {...{ data, copy, button, themeColors, busy, lang }} />
      </SettingsGroup>
      <SettingsGroup title={copy('reports')} themeColors={themeColors}>
        {!data.reports.length && row('reports', 0)}
        {data.reports.map(({ at, tier, demo, cost, taskCount, reason }, i) => <SettingsRow key={i}
          themeColors={themeColors} showCaret={false} label={t('task_assistant.reason_' + reason, lang) + ' · ' + new Date(at).toLocaleString(getLocale(lang))}
          desc={[copy('metric_' + (demo ? 'demo' : 'live')), copy('metric_' + tier),
            copy('metric_tasks') + ' ' + taskCount, cost === null ? copy('no_invoice') : usd(cost)].join(' · ')} />)}
      </SettingsGroup>
    </>}
  </>;
}
