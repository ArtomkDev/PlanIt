import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Check, Prohibit, UserMinus, X } from 'phosphor-react-native';
import { scheduleFileSharing } from '../../../shared/sharedFileRefs.cjs';
import { useAppDialog } from '../../context/AppDialogContext';
import { changeLiveSchedule, isLiveCode, watchLiveMembers } from '../../services/liveScheduleService';
import { t } from '../../utils/i18n';
import AccountAvatar from '../ui/AccountAvatar';
import AppButton from '../ui/AppButton';
import IconButton from '../ui/IconButton';
import MorphingLoader from '../ui/MorphingLoader';
import TabSwitcher from '../ui/TabSwitcher';
import LiveScheduleHistory, { collaborationError } from './LiveScheduleHistory';
import ReportPhotoButton from './ReportPhotoButton';
import ScheduleAccessSettings from './ScheduleAccessSettings';
import SettingsGroup from '../ui/SettingsKit/SettingsGroup';
import SettingsRow from '../ui/SettingsKit/SettingsRow';

const byStatus = (members, status) => members?.filter(item => item.status === status) || [];

export default function LiveScheduleMembers({ uid, scheduleId, code, requireSignIn = true, requireApproval, filesEnabled, lang, themeColors }) {
  const dialog = useAppDialog();
  const [policy, setPolicy] = useState({ requireSignIn, requireApproval: !!requireApproval });
  const [sharingFiles, setSharingFiles] = useState(scheduleFileSharing.enabled && filesEnabled === true);
  const [members, setMembers] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [failure, setFailure] = useState(null);
  const [working, setWorking] = useState(null);
  const [editing, setEditing] = useState(null);
  const [chosenTab, setChosenTab] = useState(null);
  const lock = useRef(false);
  useLayoutEffect(() => () => { lock.current = false; }, [uid, scheduleId, code]);
  useEffect(() => watchLiveMembers(uid, scheduleId, code, setMembers, error => {
    setFailure(error?.message === 'profile_refresh_failed' ? 'share.members_refresh_failed' : 'common.action_failed');
  }), [uid, scheduleId, code, attempt]);

  const busy = !!working;
  const live = !!scheduleId && isLiveCode(code);
  const copy = (key, params) => t('share.collaboration.' + key, lang, params);
  const pending = byStatus(members, 'pending');
  const active = byStatus(members, 'active');
  const requested = live ? active.filter(member => member.editAccess === 'requested') : [];
  const requestCount = pending.length + requested.length;
  const declined = byStatus(members, 'declined');
  const blocked = byStatus(members, 'blocked');
  const activeLabel = t(scheduleId ? 'share.members_active' : 'share.approved_accounts', lang);
  const tabs = [
    (policy.requireApproval || requestCount || declined.length) && { id: 'pending', label: t('share.members_tab_pending', lang), count: requestCount || undefined },
    (scheduleId || policy.requireApproval || active.length) && { id: 'active', label: activeLabel, count: active.length || undefined },
    blocked.length && { id: 'blocked', label: t('share.members_tab_blocked', lang), count: blocked.length },
  ].filter(Boolean);
  const defaultTab = requestCount ? 'pending' : tabs.some(tab => tab.id === 'active') ? 'active' : tabs[0]?.id;
  const tab = tabs.some(item => item.id === chosenTab) ? chosenTab : defaultTab;

  const perform = async (key, work) => {
    if (lock.current) return;
    lock.current = true;
    setWorking(key);
    setFailure(null);
    try {
      await work();
    } catch (error) {
      setFailure(live ? collaborationError(error) : 'common.action_failed');
    } finally {
      lock.current = false;
      setWorking(null);
    }
  };
  const decide = (action, member, editPermissions) => changeLiveSchedule(uid, {
    action, code, scheduleId, memberId: member.uid, revision: member.revision, ...(editPermissions && { editPermissions }),
  });
  const actionLabel = action => action.endsWith('Edit') ? copy(action)
    : t(action === 'remove' && !scheduleId ? 'share.revoke_access' : 'share.member_' + action, lang);
  const moderate = (action, member) => perform(action + ':' + member.uid, async () => {
    if (action === 'remove' || action === 'block') {
      const name = member.displayName || member.publicId;
      if (!await dialog.confirm({
        title: t(action === 'block' ? 'share.block_title' : scheduleId ? 'share.remove_title' : 'share.revoke_title', lang, { name }),
        message: t(action === 'block' ? 'share.block_hint' : scheduleId ? 'share.remove_hint' : 'share.revoke_hint', lang),
        confirmLabel: actionLabel(action), destructive: true,
      })) return;
    }
    if (lock.current) await decide(action, member);
  });
  const approveAll = () => perform('approve:all', async () => {
    for (const member of pending) await decide('approve', member);
  });
  const changePolicy = next => perform(next.requireApproval === policy.requireApproval ? 'require_sign_in' : 'approval', async () => {
    const stopsFiles = sharingFiles && (next.stopFiles || !next.requireApproval);
    if (stopsFiles && !await dialog.confirm({
      title: t('share.stop_files_title', lang),
      message: t('share.stop_files_hint', lang),
      confirmLabel: t('share.stop_files', lang),
      destructive: true,
    })) return;
    if (!lock.current) return;
    const result = await changeLiveSchedule(uid, { action: 'policy', code, scheduleId, ...next });
    if (stopsFiles) setSharingFiles(false);
    setPolicy({ requireSignIn: result.requireSignIn, requireApproval: result.requireApproval });
  });

  const iconAction = (action, member, icon, danger) => <IconButton key={action} icon={icon} themeColors={themeColors}
    iconColor={danger ? themeColors.dangerColor : themeColors.textColor2} disabled={busy} loading={working === action + ':' + member.uid}
    accessibilityLabel={actionLabel(action) + ' · ' + (member.displayName || member.publicId)} tooltip={actionLabel(action)}
    onPress={() => moderate(action, member)} />;
  const editButton = member => <AppButton key="permissions" variant="secondary" themeColors={themeColors}
    label={copy('permissions_title')} disabled={busy}
    accessibilityLabel={copy('permissions_title') + ' · ' + (member.displayName || member.publicId)}
    onPress={() => setEditing({ uid: member.uid, publicId: member.publicId, revision: member.revision })} />;
  const memberRow = (member, controls, role) => <SettingsRow key={member.uid} themeColors={themeColors} showCaret={false}
    leading={<AccountAvatar name={member.displayName} photoURL={member.photoURL} size={32} themeColors={themeColors} />}
    label={member.displayName || member.publicId} value={member.displayName ? member.publicId : undefined} valuePosition="below"
    desc={[role, member.comment && '«' + member.comment + '»'].filter(Boolean).join(' · ')}
    wrapRightContent={member.status === 'pending' || (live && member.status === 'active')}
    rightContent={<View style={styles.controls}>
      <ReportPhotoButton photoURL={member.photoURL} name={member.displayName || member.publicId} lang={lang} themeColors={themeColors} />
      {controls}
    </View>} />;
  const rows = {
    pending: member => memberRow(member, [
      <AppButton key="approve" icon={Check} themeColors={themeColors} label={actionLabel('approve')} disabled={busy}
        loading={working === 'approve:' + member.uid} accessibilityLabel={actionLabel('approve') + ' · ' + (member.displayName || member.publicId)}
        onPress={() => moderate('approve', member)} />,
      iconAction('decline', member, X),
      iconAction('block', member, Prohibit, true),
    ]),
    active: member => memberRow(member, [
      live && editButton(member),
      live && member.editAccess === 'requested' && iconAction('denyEdit', member, X),
      iconAction('remove', member, UserMinus), iconAction('block', member, Prohibit, true),
    ], live && (member.editAccess === 'requested' ? copy('requested') : member.editAccess === 'editor' && copy('editor'))),
    declined: member => memberRow(member, [iconAction('block', member, Prohibit, true)]),
    blocked: member => memberRow(member, [
      <AppButton key="unblock" variant="secondary" themeColors={themeColors} label={actionLabel('unblock')} disabled={busy}
        loading={working === 'unblock:' + member.uid} accessibilityLabel={actionLabel('unblock') + ' · ' + (member.displayName || member.publicId)}
        onPress={() => moderate('unblock', member)} />,
    ]),
  };
  const empty = key => <Text style={[styles.empty, { color: themeColors.textColor2 }]}>{t(key, lang)}</Text>;
  const single = tabs.length === 1;
  const editingMember = editing && active.find(member => member.uid === editing.uid);
  const LiveEditPermissions = live && editing ? require('./LiveEditPermissions').default : null;

  return <View style={styles.container}>
    <ScheduleAccessSettings {...policy} lang={lang} themeColors={themeColors} disabled={busy} pending={working} onChange={changePolicy} />
    {sharingFiles && <SettingsGroup themeColors={themeColors}>
      <SettingsRow label={t('share.stop_files', lang)} desc={t(live ? 'share.live_files_hint' : 'share.copy_files_hint', lang)}
        themeColors={themeColors} disabled={busy} danger showCaret={false}
        onPress={() => changePolicy({ ...policy, stopFiles: true })} />
    </SettingsGroup>}
    {live && <LiveScheduleHistory key={uid + code} uid={uid} code={code} owner lang={lang} themeColors={themeColors} />}
    {failure && <View style={styles.state}>
      <Text accessibilityRole="alert" style={{ color: themeColors.dangerColor }}>{t(failure, lang)}</Text>
      <AppButton themeColors={themeColors} label={t('common.retry', lang)} variant="secondary"
        onPress={() => { setFailure(null); setAttempt(value => value + 1); }} />
    </View>}
    {!failure && !members && <View accessibilityRole="progressbar" accessibilityLabel={t('schedule.loading', lang)} style={styles.loading}>
      <MorphingLoader size={28} color={themeColors.textColor2} />
    </View>}
    {members && tabs.length > 0 && <>
      {!single && <TabSwitcher tabs={tabs} activeTab={tab} onTabPress={setChosenTab} themeColors={themeColors}
        containerBackgroundColor={themeColors.backgroundColor2} containerBorderColor={themeColors.borderColor} />}
      {tab === 'pending' && <>
        {requested.length > 0 && <SettingsGroup themeColors={themeColors} title={copy('requests')}>
          {requested.map(rows.active)}
        </SettingsGroup>}
        {pending.length ? <SettingsGroup themeColors={themeColors} title={single || requested.length ? t('share.members_pending', lang) : undefined}
          headerRight={pending.length > 1 && <AppButton variant="ghost" themeColors={themeColors} label={t('share.member_approve_all', lang)}
            disabled={busy} loading={working === 'approve:all'} onPress={approveAll} />}>
          {pending.map(rows.pending)}
        </SettingsGroup> : !requested.length && empty('share.members_empty')}
        {declined.length > 0 && <SettingsGroup themeColors={themeColors} title={t('share.members_declined', lang)}>
          {declined.map(rows.declined)}
        </SettingsGroup>}
      </>}
      {tab === 'active' && (active.length ? <SettingsGroup themeColors={themeColors} title={single ? activeLabel : undefined}>
        {active.map(rows.active)}
      </SettingsGroup> : empty(scheduleId ? 'share.followers_empty' : 'share.approved_empty'))}
      {tab === 'blocked' && <SettingsGroup themeColors={themeColors} title={single ? t('share.members_blocked', lang) : undefined}>
        {blocked.map(rows.blocked)}
      </SettingsGroup>}
    </>}
    {LiveEditPermissions && <LiveEditPermissions member={editingMember || editing} lang={lang} themeColors={themeColors}
      stale={editingMember?.revision !== editing.revision}
      onSave={(action, permissions) => decide(action, editing, permissions)} onClose={() => setEditing(null)} />}
  </View>;
}

const styles = StyleSheet.create({
  container: { gap: 12 },
  state: { gap: 8 },
  loading: { alignItems: 'center', paddingVertical: 12 },
  controls: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', alignItems: 'center', gap: 4 },
  empty: { fontSize: 14, lineHeight: 20, paddingHorizontal: 16, paddingVertical: 12 },
});
