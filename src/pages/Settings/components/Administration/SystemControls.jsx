import React, { useEffect, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { getAnnouncementCopy } from '../../../../components/AnnouncementDetails';
import CalendarSheet from '../../../../components/CalendarSheet/CalendarSheet';
import AppButton from '../../../../components/ui/AppButton';
import SettingsGroup from '../../../../components/ui/SettingsKit/SettingsGroup';
import SettingsRow from '../../../../components/ui/SettingsKit/SettingsRow';
import { SPACE, TYPE } from '../../../../config/uiTokens';
import { getLocale, t } from '../../../../utils/i18n';
import { describeOrbitGift, orbitGiftDeadline, orbitGiftReasonLabel } from '../../../../utils/orbitGifts';
import { MAX_ACTIVE } from '../../../../../shared/announcementContract.cjs';
import {
  DEFAULT_ORBIT_GIFT_REASON, MAX_OPEN_GIFTS, ORBIT_GIFT_REASONS, validGiftDays, validGiftDeadline,
} from '../../../../../shared/orbitGiftContract.cjs';
import { Quantity } from './AccessControls';
import AnnouncementEditor, { AnnouncementPreview } from './AnnouncementEditor';

function GiftControls({ gifts, lang, themeColors, copy, busy, run }) {
  const [creating, setCreating] = useState(false);
  const [calendar, setCalendar] = useState(false);
  const [days, setDays] = useState('7');
  const [reason, setReason] = useState(DEFAULT_ORBIT_GIFT_REASON);
  const [choosingReason, setChoosingReason] = useState(false);
  const [date, setDate] = useState(() => new Date(Date.now() + 30 * 86400000));
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const midnight = new Date(now).setUTCHours(24, 0, 0, 0);
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, midnight - Date.now()));
    return () => clearTimeout(timer);
  }, [now]);
  const openGifts = gifts.filter(gift => gift.claimUntil > now);
  const claimUntil = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate() + 1);
  const reasonLabel = key => orbitGiftReasonLabel(key, lang);
  const deadline = orbitGiftDeadline(claimUntil, lang);
  const validDays = /^[1-9]\d{0,2}$/.test(days) && validGiftDays(Number(days));
  const validDate = validGiftDeadline(claimUntil, now);
  const publish = async () => {
    const result = await run('publishOrbitGift', { days: Number(days), claimUntil, reason },
      [reasonLabel(reason), deadline, copy('gift_scope')].join('\n'));
    if (result) setCreating(false);
  };
  const button = { themeColors, disabled: busy, variant: 'tinted' };
  return <SettingsGroup title={copy('gifts')} themeColors={themeColors}>
    {openGifts.map(gift => {
      const { title: label, reason: description, deadline: expires } = describeOrbitGift(gift, lang);
      const desc = [description, expires].join('\n');
      return <SettingsRow key={gift.id} themeColors={themeColors} label={label} desc={desc} wrapRightContent showCaret={false}
        rightContent={<AppButton {...button} variant="dangerSoft" label={copy('withdrawOrbitGift')}
          accessibilityLabel={[copy('withdrawOrbitGift'), label, desc].join(', ')}
          onPress={() => run('withdrawOrbitGift', { giftId: gift.id }, [label, desc, copy('gift_withdraw_scope')].join('\n'))} />} />;
    })}
    {openGifts.length >= MAX_OPEN_GIFTS ? <Text style={[styles.block, TYPE.caption, { color: themeColors.textColor2 }]}>
      {copy('gifts_full')}
    </Text> : creating ? <>
      <View style={styles.block}>
        <Quantity label={copy('gift_days')} value={days} onChange={setDays} presets={[1, 7, 14, 30]}
          format={count => copy('day_count', { count })} busy={busy} themeColors={themeColors}
          invalid={!validDays && copy('gift_duration')} />
      </View>
      <SettingsRow themeColors={themeColors} label={copy('gift_reason')} value={reasonLabel(reason)} valuePosition="below"
        accessibilityState={{ expanded: choosingReason }} disabled={busy} onPress={() => setChoosingReason(open => !open)} />
      {choosingReason && <View accessibilityRole="radiogroup" accessibilityLabel={copy('gift_reason')}>
        {ORBIT_GIFT_REASONS.map(key => <SettingsRow key={key} themeColors={themeColors}
          label={reasonLabel(key)} showCaret={false} disabled={busy} value={key === reason ? '✓' : ''}
          accessibilityRole="radio" accessibilityLabel={reasonLabel(key)} accessibilityState={{ checked: key === reason }}
          onPress={() => { setReason(key); setChoosingReason(false); }} />)}
      </View>}
      <SettingsRow themeColors={themeColors} label={copy('gift_date')} desc={deadline}
        onPress={() => setCalendar(true)} disabled={busy} />
      <View style={styles.block}>
        {!validDate && <Text accessibilityRole="alert" style={{ color: themeColors.dangerColor }}>{copy('gift_deadline')}</Text>}
        <AppButton {...button} label={copy('publishOrbitGift')} disabled={busy || !validDays || !validDate} onPress={publish} />
        <AppButton {...button} variant="ghost" label={t('common.cancel', lang)} onPress={() => setCreating(false)} />
      </View>
      <CalendarSheet visible={calendar} currentDate={date} onDateSelect={setDate} onClose={() => setCalendar(false)} />
    </> : <View style={styles.block}>
      <AppButton {...button} label={copy('new_gift')} onPress={() => {
        setReason(DEFAULT_ORBIT_GIFT_REASON);
        setChoosingReason(false);
        setCreating(true);
      }} />
    </View>}
  </SettingsGroup>;
}

export default function SystemControls({ copy, themeColors, lang, pending, error, onAction, onOpenSite, settings, setSettings }) {
  const [editing, setEditing] = useState(false);
  const [expanded, setExpanded] = useState(null);
  const [notice, setNotice] = useState(null);
  const busy = !!pending;
  const { board, ai, orbitGifts } = settings;
  const button = { themeColors, disabled: busy, variant: 'secondary' };
  const run = async (action, parameters, summary) => {
    setNotice(null);
    const result = await onAction(action, parameters, summary);
    if (!result) return;
    if (result.preview) return result.preview;
    if (action === 'publishAnnouncement') {
      setEditing(false);
      setNotice('announcement_published');
    }
    if (action === 'withdrawAnnouncement') {
      setExpanded(null);
      setNotice('announcement_withdrawn');
    }
    if (action === 'publishOrbitGift') setNotice('gift_published');
    if (action === 'withdrawOrbitGift') setNotice('gift_withdrawn');
    if (result.board && (!result.board.enabled || result.board.items.length >= MAX_ACTIVE)) setEditing(false);
    setSettings(previous => ({
      ...previous,
      board: result.board ?? previous?.board,
      ai: { ...previous?.ai, ...result.ai },
      orbitGifts: result.orbitGifts ?? previous?.orbitGifts,
    }));
    return result;
  };
  const hint = [TYPE.caption, { color: themeColors.textColor2 }];
  const feedback = error
    ? <Text accessibilityRole="alert" style={[TYPE.body, { color: themeColors.dangerColor }]}>{copy(error)}</Text>
    : notice && <Text accessibilityLiveRegion="polite" style={hint}>{copy(notice)}</Text>;

  return <>
    {!editing && feedback}
    {ai && <SettingsGroup title={copy('ai_services')} themeColors={themeColors}>
      {['assistant', 'recognition'].map(service => {
        const state = ai[service];
        const action = state === 'running' ? 'pauseAi' : 'resumeAi';
        const name = copy('ai_' + service);
        return <SettingsRow key={service} themeColors={themeColors} showCaret={false} wrapRightContent
          label={name} desc={copy('ai_' + state)}
          rightContent={state !== 'disabled' && <AppButton {...button} label={copy(action)}
            accessibilityLabel={copy(action) + ' · ' + name} variant={state === 'running' ? 'secondary' : 'tinted'}
            onPress={() => run(action, { service }, name)} />} />;
      })}
    </SettingsGroup>}
    {Platform.OS !== 'ios' && orbitGifts && <GiftControls gifts={orbitGifts} {...{ lang, themeColors, copy, busy, run }} />}
    {board && <SettingsGroup title={copy('announcements')} themeColors={themeColors}>
      {board.items.map(item => {
        const { title } = getAnnouncementCopy(item, lang);
        const time = new Date(item.expiresAt).toLocaleString(getLocale(lang), { dateStyle: 'medium', timeStyle: 'short' });
        const open = expanded === item.id;
        return <View key={item.id}>
          <SettingsRow themeColors={themeColors} label={title} desc={copy('announcement_until', { time })}
            accessibilityState={{ expanded: open }} onPress={() => setExpanded(open ? null : item.id)} />
          <View style={[styles.block, styles.actions]}>
            {open && <AnnouncementPreview {...{ item, copy, themeColors, lang }} />}
            <AppButton {...button} variant="dangerSoft" label={copy('withdrawAnnouncement')}
              accessibilityLabel={copy('withdrawAnnouncement') + ' · ' + title}
              onPress={() => run('withdrawAnnouncement', { announcementId: item.id }, title)} />
          </View>
        </View>;
      })}
      <View style={styles.block}>
        {!board.enabled ? <Text style={hint}>{copy('announcements_disabled')}</Text>
          : board.items.length >= MAX_ACTIVE ? <Text style={hint}>{copy('announcements_full')}</Text>
            : editing ? <AnnouncementEditor {...{ copy, themeColors, lang, pending, run }}
              feedback={feedback} onCancel={() => setEditing(false)} />
              : <>
                <AppButton {...button} variant="tinted" label={copy('new_announcement')}
                  onPress={() => { setNotice(null); setEditing(true); }} />
                {Platform.OS !== 'web' && <AppButton {...button} variant="ghost"
                  label={copy('announcement_web_image')} onPress={onOpenSite} />}
              </>}
      </View>
    </SettingsGroup>}
  </>;
}

const styles = StyleSheet.create({
  block: { padding: SPACE.lg, gap: SPACE.sm },
  actions: { paddingTop: 0 },
});
