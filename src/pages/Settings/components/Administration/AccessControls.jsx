import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Cloud, ClockCounterClockwise, Sparkle, UserCircle } from 'phosphor-react-native';
import { OrbitIcon } from '../../../../components/ui/BrandIcons';
import AppButton from '../../../../components/ui/AppButton';
import TextInput from '../../../../components/ui/AppTextInput';
import SettingsGroup from '../../../../components/ui/SettingsKit/SettingsGroup';
import SettingsRow from '../../../../components/ui/SettingsKit/SettingsRow';
import { getLocale, t } from '../../../../utils/i18n';
import { AvatarPreview } from './AvatarReports';

function Quantity({ label, value, onChange, presets, busy, themeColors, invalid, format }) {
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

export default function AccessControls({ status, ownId, busy, button, copy, lang, themeColors }) {
  const [days, setDays] = useState('30');
  const [count, setCount] = useState('5');
  const [historyOpen, setHistoryOpen] = useState(false);
  const date = time => new Date(time).toLocaleString(getLocale(lang), { dateStyle: 'medium', timeStyle: 'short' });
  const { premiumUntil, restrictedUntil, unlimited, bonusUntil, bonusCount, history } = status;
  const { avatarPhoto, avatarHidden, avatarBlocked, avatarReports, avatarPreview } = status;
  const avatarState = avatarBlocked ? 'avatar_blocked' : !avatarPhoto ? 'avatar_none' : avatarHidden ? 'avatar_hidden' : 'avatar_visible';
  const timed = !!premiumUntil && premiumUntil !== 'lifetime';
  const validDays = /^[1-9]\d{0,4}$/.test(days) && Number(days) <= 36500;
  const validCount = /^([1-9]|10)$/.test(count);
  const premiumLabel = key => t('settings.account_settings.premium' + key, lang,
    timed ? { time: date(premiumUntil) } : {});
  const row = { themeColors, showCaret: false };
  return <View accessibilityLiveRegion="polite">
    <SettingsGroup title={copy('reviewed', { id: status.publicId })} themeColors={themeColors}>
      <SettingsRow {...row} icon={OrbitIcon} iconColor={themeColors.accentTextColor} label={copy('manual_access')}
        desc={timed ? premiumLabel('_until') : premiumUntil ? premiumLabel('_lifetime') : copy('inactive')} />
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
    <SettingsGroup themeColors={themeColors}>
      <SettingsRow {...row} icon={Sparkle} label={copy('recognition')}
        desc={copy(unlimited ? 'unlimited' : bonusUntil ? 'bonus_until' : 'standard',
          bonusUntil ? { count: bonusCount, time: date(bonusUntil) } : {})} />
      <View style={styles.actions}>
        {button(unlimited ? 'revoke' : 'grant')}
        {!unlimited && !bonusUntil && <>
          <Quantity label={copy('extra')} value={count} onChange={setCount} presets={[1, 3, 5, 10]}
            format={count => copy('attempt_count', { count })} busy={busy} themeColors={themeColors}
            invalid={!validCount && copy('bonus_range')} />
          {button('bonus', 'tinted', !validCount, { count: Number(count) })}
        </>}
        {!!bonusUntil && button('removeBonus', 'dangerSoft')}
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
        leading={avatarPhoto ? <AvatarPreview uri={avatarPreview} themeColors={themeColors} /> : undefined}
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
      {historyOpen && history.map(({ at, action, days, count }, index) => <SettingsRow {...row}
        key={at + '-' + index} label={copy('history_' + action, { count: days ?? count ?? 5 })} desc={date(at)} />)}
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
