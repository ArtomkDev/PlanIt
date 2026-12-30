import React from 'react';
import { View } from 'react-native';
import AppButton from '../../../../components/ui/AppButton';
import SettingsGroup from '../../../../components/ui/SettingsKit/SettingsGroup';
import SettingsRow from '../../../../components/ui/SettingsKit/SettingsRow';
import { getLocale, t } from '../../../../utils/i18n';
import { AvatarPreview } from './AvatarReports';

export function describeTerms(terms, copy, lang, date) {
  return terms.map(({ source, store, startedAt, until }) => {
    const provider = source === 'subscription' && ['app_store', 'play_store', 'paddle'].includes(store) ? store : source;
    const name = copy('member_' + (provider === 'lifetime' ? 'manual' : provider));
    const start = startedAt ? date(startedAt) : copy('member_unknown_start');
    const end = until === 'lifetime' ? t('settings.account_settings.premium_lifetime', lang) : date(until);
    return name + '\n' + start + ' – ' + end;
  }).join('\n');
}

export default function PremiumMembers({ data, copy, themeColors, lang, busy, onLoad, onPrevious, onClose, onOpen }) {
  const date = new Intl.DateTimeFormat(getLocale(lang), { dateStyle: 'medium', timeStyle: 'short' }).format;
  return <SettingsGroup themeColors={themeColors} title={copy('members')}
    headerRight={<AppButton label={copy('members_hide')} themeColors={themeColors}
      variant="ghost" disabled={busy} onPress={onClose} />}>
    <SettingsRow label={copy('members_checked', { time: date(data.checkedAt) })} themeColors={themeColors} showCaret={false} />
    {data.items.map(({ publicId, terms, avatarPreview }) => {
      const desc = describeTerms(terms, copy, lang, date);
      return <SettingsRow key={publicId} themeColors={themeColors} label={publicId} desc={desc}
        leading={<AvatarPreview uri={avatarPreview} publicId={publicId} themeColors={themeColors} />}
        accessibilityLabel={publicId + ', ' + desc} disabled={busy} onPress={() => onOpen(publicId)} />;
    })}
    {!data.items.length && !data.next && <SettingsRow themeColors={themeColors}
      label={copy('members_empty')} showCaret={false} />}
    {(onPrevious || data.next) && <View style={{ padding: 12, flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {onPrevious && <AppButton label={copy('members_previous')} themeColors={themeColors} variant="secondary"
        style={{ flexGrow: 1 }} disabled={busy} onPress={onPrevious} />}
      {data.next && <AppButton label={copy('members_next')} themeColors={themeColors} variant="secondary"
        style={{ flexGrow: 1 }} disabled={busy} onPress={() => onLoad(data.next)} />}
    </View>}
  </SettingsGroup>;
}
