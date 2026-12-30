import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Cloud, ClockCounterClockwise, Sparkle, UserCircle } from 'phosphor-react-native';
import AppButton from '../../../../components/ui/AppButton';
import TextInput from '../../../../components/ui/AppTextInput';
import SettingsGroup from '../../../../components/ui/SettingsKit/SettingsGroup';
import SettingsRow from '../../../../components/ui/SettingsKit/SettingsRow';
import { getLocale, t } from '../../../../utils/i18n';
import DiagnosticLog from '../DiagnosticLog';
import { AvatarPreview } from './AvatarReports';
import { describeTerms } from './PremiumMembers';

export function Quantity({ label, value, onChange, presets, busy, themeColors, invalid, format }) {
  return <View style={styles.stack}>
    <Text style={[styles.caption, { color: themeColors.textColor2 }]}>{label}</Text>
    <View style={styles.options}>
      <TextInput accessibilityLabel={label} inputMode="numeric" value={value} editable={!busy}
        onChangeText={onChange} autoComplete="off" aria-invalid={!!invalid}
        style={[styles.input, { borderColor: invalid ? themeColors.dangerColor : themeColors.borderColor,
          backgroundColor: themeColors.backgroundColor, color: themeColors.textColor }]} />
      {presets.map(n => <AppButton key={n} label={String(n)} accessibilityLabel={format(n)}
        variant={Number(value) === n ? 'tinted' : 'secondary'} disabled={busy} themeColors={themeColors}
        style={styles.option} onPress={() => onChange(String(n))} />)}
    </View>
    {invalid && <Text accessibilityRole="alert" style={{ color: themeColors.dangerColor }}>{invalid}</Text>}
  </View>;
}

function UserDiagnostics({ load, loading, busy, copy, date, lang, themeColors }) {
  const [report, setReport] = useState();
  const open = report !== undefined;
  useEffect(() => {
    if (!report) return;
    const timer = setTimeout(() => setReport(null), Math.max(0, report.expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [report]);

  const refresh = async () => {
    setReport(undefined);
    const result = await load();
    if (result) setReport(result.diagnostics?.expiresAt > Date.now() ? result.diagnostics : null);
  };
  return <SettingsGroup themeColors={themeColors} title={open ? copy('diagnostics') : undefined}>
    <View style={[styles.actions, styles.options]}>
      <AppButton themeColors={themeColors} variant="secondary" style={styles.option}
        label={copy(open ? 'audit_refresh' : 'diagnostics')} loading={loading} disabled={busy} onPress={refresh} />
      {open && <AppButton themeColors={themeColors} variant="ghost" style={styles.option}
        label={copy('audit_hide')} onPress={() => setReport(undefined)} />}
    </View>
    {report === null && <SettingsRow themeColors={themeColors} showCaret={false}
      label={copy('diagnostics_empty')} desc={copy('diagnostics_help')} />}
    {report && <SettingsRow themeColors={themeColors} showCaret={false}
      label={copy('audit_' + report.platform) + ' · ' + report.version}
      desc={copy('diagnostics_period', { start: date(report.sharedAt), end: date(report.expiresAt) })} />}
    {report && <DiagnosticLog entries={report.entries} colors={themeColors} lang={lang} />}
  </SettingsGroup>;
}

export default function AccessControls({ status, ownId, busy, button, copy, lang, themeColors, onDiagnostics, loadingDiagnostics }) {
  const [days, setDays] = useState('30');
  const [percent, setPercent] = useState('25');
  const [historyOpen, setHistoryOpen] = useState(false);
  const date = time => new Date(time).toLocaleString(getLocale(lang), { dateStyle: 'medium', timeStyle: 'short' });
  const { premiumUntil, restrictedUntil, terms, history, bonusUntil, bonusPercent, unlimited } = status;
  const { avatarPhoto, avatarHidden, avatarBlocked, avatarReports, avatarPreview } = status;
  const avatarState = avatarBlocked ? 'avatar_blocked' : !avatarPhoto ? 'avatar_none' : avatarHidden ? 'avatar_hidden' : 'avatar_visible';
  const timed = !!premiumUntil && premiumUntil !== 'lifetime';
  const validDays = /^[1-9]\d{0,4}$/.test(days) && Number(days) <= 36500;
  const validPercent = /^([1-9]\d?|100)$/.test(percent);
  const premiumLabel = key => t('settings.account_settings.premium' + key, lang,
    timed ? { time: date(premiumUntil) } : {});
  const row = { themeColors, showCaret: false };
  return <View accessibilityLiveRegion="polite">
    <SettingsGroup title={copy('reviewed', { id: status.publicId })} themeColors={themeColors}>
      <SettingsRow {...row}
        leading={<AvatarPreview uri={avatarPreview} publicId={status.publicId} themeColors={themeColors} />}
        label={copy(terms?.length ? 'orbit_access' : 'manual_access')}
        desc={terms?.length ? describeTerms(terms, copy, lang, date)
          : timed ? premiumLabel('_until') : premiumUntil ? premiumLabel('_lifetime') : copy('inactive')} />
      <View style={styles.actions}>
        <Quantity label={copy('days')} value={days} onChange={setDays} presets={[7, 30, 90, 365]}
          format={count => copy('day_count', { count })} busy={busy} themeColors={themeColors}
          invalid={!validDays && copy('premium_duration')} />
        {timed && button('extendPremium', 'primary', !validDays, { days: Number(days) })}
        {button('setPremium', premiumUntil ? 'secondary' : 'primary', !validDays, { days: Number(days) })}
        {premiumUntil !== 'lifetime' && button('lifetime', 'tinted')}
        {!!premiumUntil && button('removePremium', 'dangerSoft')}
      </View>
    </SettingsGroup>
    <UserDiagnostics load={onDiagnostics} loading={loadingDiagnostics} {...{ busy, copy, date, lang, themeColors }} />
    <SettingsGroup title={copy('ai_limits')} themeColors={themeColors}>
      <SettingsRow {...row} icon={Sparkle} label={copy('ai_shared')}
        desc={unlimited ? copy('unlimited') : bonusUntil ? copy('bonus_until', {
          percent: bonusPercent, time: date(bonusUntil),
        }) : copy('standard')} />
      <View style={styles.actions}>
        {button(unlimited ? 'revoke' : 'grant', 'secondary', false, { service: 'ai' })}
        {!unlimited && !bonusUntil && <>
          <Quantity label={copy('extra')} value={percent} onChange={setPercent} presets={[10, 25, 50, 100]}
            format={percent => copy('bonus_percent', { percent })} busy={busy} themeColors={themeColors}
            invalid={!validPercent && copy('bonus_range')} />
          {button('bonus', 'tinted', !validPercent, { service: 'ai', percent: Number(percent) })}
        </>}
        {!!bonusUntil && button('removeBonus', 'dangerSoft', false, { service: 'ai' })}
      </View>
    </SettingsGroup>
    {ownId !== status.publicId && <SettingsGroup themeColors={themeColors}>
      <SettingsRow {...row} icon={Cloud} label={copy('cloud')}
        desc={restrictedUntil ? copy('restricted_until', { time: date(restrictedUntil) }) : copy('available')} />
      <View style={styles.actions}>
        {restrictedUntil ? button('restore') : button('restrict', 'dangerSoft')}
      </View>
    </SettingsGroup>}
    <SettingsGroup themeColors={themeColors}>
      <SettingsRow {...row} icon={UserCircle} label={copy('avatar')}
        leading={avatarPhoto ? <AvatarPreview uri={avatarPreview} publicId={status.publicId} themeColors={themeColors} /> : undefined}
        desc={copy(avatarState) + (avatarReports ? ' · ' + copy('avatar_report_count', { count: avatarReports }) : '')} />
      <View style={styles.actions}>
        {(!!avatarReports || avatarHidden) && button('dismissAvatarReports', avatarHidden ? 'primary' : 'secondary')}
        {avatarPhoto && button('removeAvatar', 'dangerSoft')}
        {avatarBlocked ? button('unblockAvatar') : button('blockAvatar', 'dangerSoft')}
      </View>
    </SettingsGroup>
    {!!history?.length && <SettingsGroup themeColors={themeColors}>
      <SettingsRow themeColors={themeColors} label={copy('history')} icon={ClockCounterClockwise}
        accessibilityState={{ expanded: historyOpen }} onPress={() => setHistoryOpen(value => !value)} />
      {historyOpen && history.map(({ at, action, days, count, service, percent }, index) => <SettingsRow {...row}
        key={at + '-' + index} label={percent ? copy('history_bonus_percent', { percent })
          : copy('history_' + action, { count: days ?? count ?? 5 })}
        desc={[service && copy(service === 'ai' ? 'ai_shared' : 'ai_' + service), date(at)].filter(Boolean).join(' · ')} />)}
    </SettingsGroup>}
  </View>;
}

const styles = StyleSheet.create({
  actions: { padding: 16, gap: 10 },
  stack: { gap: 8 },
  caption: { fontSize: 14, lineHeight: 20, fontWeight: '600' },
  options: { flexDirection: 'row', gap: 6, flexWrap: 'wrap', alignItems: 'stretch' },
  input: { flexGrow: 2, flexBasis: 76, minWidth: 72, minHeight: 44, paddingHorizontal: 8, fontSize: 16,
    textAlign: 'center', fontVariant: ['tabular-nums'], borderWidth: 1, borderRadius: 12 },
  option: { flexGrow: 1, minWidth: 44, paddingHorizontal: 8 },
});
