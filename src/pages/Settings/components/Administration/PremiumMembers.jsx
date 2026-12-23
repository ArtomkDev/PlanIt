import React from 'react';
import { View } from 'react-native';
import AppButton from '../../../../components/ui/AppButton';
import SettingsGroup from '../../../../components/ui/SettingsKit/SettingsGroup';
import SettingsRow from '../../../../components/ui/SettingsKit/SettingsRow';
import { getLocale, t } from '../../../../utils/i18n';

export default function PremiumMembers({ data, copy, themeColors, lang, busy, loading, onLoad, onPrevious, onClose, onOpen }) {
  const date = time => new Date(time).toLocaleString(getLocale(lang), { dateStyle: 'medium', timeStyle: 'short' });
  const describe = ({ source, store, startedAt, until }) => {
    const name = source === 'subscription' ? copy('member_' + (store || 'subscription'))
      : copy('member_' + (source === 'lifetime' ? 'manual' : source));
    const start = startedAt ? date(startedAt) : copy('member_unknown_start');
    const end = until === 'lifetime' ? t('settings.account_settings.premium_lifetime', lang) : date(until);
    return name + '\n' + start + ' – ' + end;
  };
  return <SettingsGroup themeColors={themeColors} title={data && copy('members')}>
    <View style={{ padding: 12, flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      <AppButton label={copy(data ? 'members_refresh' : 'members')} themeColors={themeColors}
        variant="secondary" style={{ flexGrow: 1 }} disabled={busy} loading={loading} onPress={() => onLoad()} />
      {data && <AppButton label={copy('members_hide')} themeColors={themeColors}
        variant="ghost" disabled={busy} onPress={onClose} />}
    </View>
    {data && <SettingsRow label={copy('members_checked', { time: date(data.checkedAt) })}
      themeColors={themeColors} showCaret={false} />}
    {data?.items.map(({ publicId, terms }) => {
      const desc = terms.map(describe).join('\n');
      return <SettingsRow key={publicId} themeColors={themeColors} label={publicId} desc={desc}
        accessibilityLabel={publicId + ', ' + desc} disabled={busy} onPress={() => onOpen(publicId)} />;
    })}
    {data && !data.items.length && !data.next && <SettingsRow themeColors={themeColors}
      label={copy('members_empty')} showCaret={false} />}
    {(onPrevious || data?.next) && <View style={{ padding: 12, flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {onPrevious && <AppButton label={copy('members_previous')} themeColors={themeColors} variant="secondary"
        style={{ flexGrow: 1 }} disabled={busy} onPress={onPrevious} />}
      {data.next && <AppButton label={copy('members_next')} themeColors={themeColors} variant="secondary"
        style={{ flexGrow: 1 }} disabled={busy} onPress={() => onLoad(data.next)} />}
    </View>}
  </SettingsGroup>;
}
