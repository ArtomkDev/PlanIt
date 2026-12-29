import React, { useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { getAnnouncementCopy } from '../../../../components/AnnouncementDetails';
import AppButton from '../../../../components/ui/AppButton';
import SettingsGroup from '../../../../components/ui/SettingsKit/SettingsGroup';
import SettingsRow from '../../../../components/ui/SettingsKit/SettingsRow';
import { SPACE, TYPE } from '../../../../config/uiTokens';
import { getLocale } from '../../../../utils/i18n';
import { MAX_ACTIVE } from '../../../../../functions/src/announcementContract.cjs';
import AnnouncementEditor, { AnnouncementPreview } from './AnnouncementEditor';

export default function SystemControls({ copy, themeColors, lang, pending, error, onAction, onOpenSite, settings, setSettings }) {
  const [editing, setEditing] = useState(false);
  const [expanded, setExpanded] = useState(null);
  const [notice, setNotice] = useState(null);
  const busy = !!pending;
  const { board, ai } = settings;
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
    if (result.board && (!result.board.enabled || result.board.items.length >= MAX_ACTIVE)) setEditing(false);
    setSettings(previous => ({
      board: result.board ?? previous?.board,
      ai: { ...previous?.ai, ...result.ai },
    }));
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
