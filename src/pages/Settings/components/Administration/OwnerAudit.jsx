import React, { useState } from 'react';
import { Text, View } from 'react-native';
import AppButton from '../../../../components/ui/AppButton';
import SettingsGroup from '../../../../components/ui/SettingsKit/SettingsGroup';
import SettingsRow from '../../../../components/ui/SettingsKit/SettingsRow';
import { getLocale, t } from '../../../../utils/i18n';

const auditActions = ['lock', 'unlock', 'finish', 'prepare', 'activate', 'disable', 'retire', 'invalid'];
const join = parts => parts.filter(Boolean).join(' · ');

function auditDetails(entry, copy, lang, date) {
  const { client = {}, before, after, cursor } = entry;
  const value = (key, current) => {
    if (current === 'lifetime') return t('settings.account_settings.premium_lifetime', lang);
    if (typeof current === 'boolean') return copy(current ? 'audit_yes' : 'audit_no');
    if (key.endsWith('Until')) return current ? date(current) : '—';
    return current ?? '—';
  };
  const changes = Object.keys(after || {}).filter(key => before[key] !== after[key])
    .map(key => join([copy('audit_' + key), value(key, before[key]) + ' → ' + value(key, after[key])]));
  const device = join([client.brand, client.model, client.os, client.osVersion, client.osBuild]);
  return [
    entry.uid && join([copy('audit_actor'), entry.ownerId, entry.uid]),
    entry.targetUid && join([copy('audit_target'), entry.targetUid]),
    entry.signedInAt && join([copy('audit_sign_in'), date(entry.signedInAt), entry.provider]),
    entry.reason && join([copy('audit_reason'), entry.reason]),
    entry.days && copy('day_count', { count: entry.days }),
    entry.count && join([copy('audit_bonusCount'), entry.count]),
    entry.free && !after && copy('limits_summary', entry),
    ...changes,
    cursor && join([copy('audit_cursor'), typeof cursor === 'string' ? cursor : join([cursor.source, cursor.publicId])]),
    entry.viewed?.length && join([copy('audit_viewed'), entry.viewed.join(', ')]),
    entry.ip && join([copy('audit_ip'), entry.ip]),
    (device || client.deviceId || client.version || entry.userAgent) && copy('audit_client'),
    device, client.deviceId && join([copy('audit_device'), client.deviceId]),
    client.version && join([copy('audit_version'), client.version, client.build]),
    entry.userAgent, entry.sessionId && join([copy('audit_session'), entry.sessionId]),
    entry.startedBy && join([copy('audit_start'), entry.startedBy]),
    entry.requestId && join([copy('audit_request'), entry.requestId]),
    join([copy('audit_event'), entry.id]),
  ].filter(Boolean).join('\n');
}

export default function OwnerAudit({ data, copy, themeColors, lang, busy, loading, onLoad, onPrevious, onClose }) {
  const [expanded, setExpanded] = useState(null);
  const date = time => new Date(time).toLocaleString(getLocale(lang), { dateStyle: 'medium', timeStyle: 'medium' });
  const controls = { padding: 12, flexDirection: 'row', flexWrap: 'wrap', gap: 8 };
  const button = { themeColors, variant: 'secondary', disabled: busy, style: { flexGrow: 1 } };
  return <SettingsGroup themeColors={themeColors} title={data && copy('audit')}>
    <View style={controls}>
      <AppButton {...button} label={copy(data ? 'audit_refresh' : 'audit')} loading={loading} onPress={() => onLoad()} />
      {data && <AppButton label={copy('audit_hide')} themeColors={themeColors}
        variant="ghost" disabled={busy} onPress={onClose} />}
    </View>
    {data?.items.map(entry => {
      const open = expanded === entry.id;
      const action = copy(auditActions.includes(entry.action) ? 'audit_' + entry.action : entry.action);
      const label = join([action, entry.publicId]);
      const desc = join([date(entry.at), copy('audit_' + entry.outcome), copy('audit_' + (entry.platform || entry.source))]);
      return <View key={entry.id}>
        <SettingsRow themeColors={themeColors} label={label} desc={desc}
          danger={!!entry.reason || entry.outcome === 'denied'} accessibilityLabel={label + ', ' + desc}
          accessibilityState={{ expanded: open }} onPress={() => setExpanded(open ? null : entry.id)} />
        {open && <Text selectable style={{ paddingHorizontal: 16, paddingBottom: 14, fontSize: 14, lineHeight: 21,
          color: themeColors.textColor, userSelect: 'text', overflowWrap: 'anywhere' }}>
          {auditDetails(entry, copy, lang, date)}
        </Text>}
      </View>;
    })}
    {data && !data.items.length && <SettingsRow themeColors={themeColors} label={copy('audit_empty')} showCaret={false} />}
    {(onPrevious || data?.next) && <View style={controls}>
      {onPrevious && <AppButton {...button} label={copy('members_previous')} onPress={onPrevious} />}
      {data.next && <AppButton {...button} label={copy('members_next')} onPress={() => onLoad(data.next)} />}
    </View>}
  </SettingsGroup>;
}
