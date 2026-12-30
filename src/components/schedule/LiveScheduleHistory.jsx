import React, { useLayoutEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { ArrowClockwise, ClockCounterClockwise, Plus, Trash } from 'phosphor-react-native';
import { useAppDialog } from '../../context/AppDialogContext';
import { changeLiveSchedule } from '../../services/liveScheduleService';
import { getLocale, t } from '../../utils/i18n';
import AppButton from '../ui/AppButton';
import IconButton from '../ui/IconButton';
import SettingsGroup from '../ui/SettingsKit/SettingsGroup';
import SettingsRow from '../ui/SettingsKit/SettingsRow';
import TabSwitcher from '../ui/TabSwitcher';

export function collaborationError(error, action) {
  switch (error?.message) {
    case 'app_check':
      return ['recaptcha', 'throttled', 'timeout'].includes(error.reason)
        ? 'settings.account_settings.owner.app_check_' + error.reason
        : 'task_assistant.app_check';
    case 'limit_reached':
      return action === 'requestEdit' ? 'share.collaboration.request_limit' : 'share.collaboration.limit_reached';
    case 'stale_version':
    case 'backup_unavailable':
    case 'not_found':
    case 'forbidden':
      return 'share.collaboration.' + error.message;
    default:
      return 'common.action_failed';
  }
}

function classContext(event, lang) {
  if (event.action === 'assistantEdit' && event.scopes && event.detail) {
    return event.detail.split('\n').map((line, index) => {
      const scope = event.scopes[index];
      if (!scope) return line;
      const label = Number.isInteger(scope) ? t('task_assistant.scope_cycle', lang, { week: scope })
        : t('task_assistant.scope_' + scope, lang);
      return line + ' · ' + label;
    }).join('\n');
  }
  if (event.counts) {
    return ['added', 'changed', 'removed'].filter(key => event.counts[key] > 0)
      .map(key => t('share.collaboration.' + key, lang, { count: event.counts[key] })).join(' · ');
  }
  const locale = getLocale(lang);
  const day = event.date
    ? new Date(event.date + 'T12:00:00').toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
    : Number.isInteger(event.dayIndex) && new Date(2024, 0, 1 + event.dayIndex).toLocaleDateString(locale, { weekday: 'short' });
  return [event.week && t('common.week', lang, { week: event.week }), day, event.detail].filter(Boolean).join(' · ');
}

export default function LiveScheduleHistory({ uid, code, scheduleId, owner = false, canCreate = owner, canUndo = false, lang, themeColors }) {
  const dialog = useAppDialog();
  const [expanded, setExpanded] = useState(false);
  const [tab, setTab] = useState('backups');
  const [history, setHistory] = useState(null);
  const [failure, setFailure] = useState(null);
  const [working, setWorking] = useState(null);
  const lock = useRef(false);
  // The app-wide confirmation can outlive this schedule's history panel.
  useLayoutEffect(() => () => { lock.current = false; }, []);
  const archived = !code && owner && !!scheduleId;
  if (!code && !archived) return null;
  const archives = history?.archives || [];
  const selected = history?.archiveCode ? archives.find(item => item.code === history.archiveCode) : archives[0];
  const busy = !!working;
  const copy = (key, params) => t('share.collaboration.' + key, lang, params);
  const actor = value => value === 'owner' ? copy('owner') : value;
  const stamp = at => new Date(at).toLocaleString(getLocale(lang), { dateStyle: 'medium', timeStyle: 'medium' });
  const archiveLabel = item => stamp(item.at) + ' · …' + item.code.slice(-6);
  const version = number => copy('version', { version: number });
  const run = async (action, backup) => {
    if (lock.current) return;
    lock.current = true;
    setWorking(backup ? action + ':' + backup.id : action);
    setFailure(null);
    let updated = false;
    try {
      let archiveCode = selected?.code;
      if (action === 'chooseArchive') {
        archiveCode = await dialog.choose({
          title: copy('choose_archive'),
          options: archives.map(item => ({ label: archiveLabel(item), value: item.code, primary: item === selected })),
        });
        if (!archiveCode || archiveCode === selected?.code) return;
      }
      const target = archived ? { scheduleId, ...(archiveCode && { archiveCode }) } : { code };
      if (backup && !await dialog.confirm({
        title: copy(action + 'Title', { time: stamp(backup.at) }),
        message: copy((archived ? 'archive_' : '') + action + 'Hint'),
        confirmLabel: action === 'restoreBackup' ? copy('restore') : t('common.delete', lang),
        destructive: true,
      })) return;
      if (backup || action === 'createBackup') {
        if (!lock.current) return;
        await changeLiveSchedule(uid, { action, ...target, sourceVersion: history.sourceVersion, ...(backup && { backupId: backup.id }) });
        updated = true;
      }
      if (!lock.current) return;
      const more = action === 'more';
      const page = await changeLiveSchedule(uid, { action: 'collaboration', ...target, ...(more && { cursor: history.nextCursor }) });
      setHistory(more ? { ...history, events: history.events.concat(page.events), nextCursor: page.nextCursor } : page);
    } catch (error) {
      if (!archived || error?.message === 'not_found') setHistory(null);
      setFailure(updated ? 'share.collaboration.refresh_failed' : collaborationError(error, action));
    } finally {
      setWorking(null);
      lock.current = false;
    }
  };
  const toggle = () => {
    setExpanded(!expanded);
    if (!expanded) run('refresh');
    else setHistory(null);
  };
  const row = { themeColors, showCaret: false };
  const backupRow = backup => {
    const time = stamp(backup.at);
    const canRestore = owner || (canUndo && backup.canRestore === true);
    return <SettingsRow {...row} key={backup.id} label={time} wrapRightContent
      desc={[copy(backup.automatic ? 'automatic' : 'manual'), actor(backup.actor), version(backup.version)].join(' · ')}
      rightContent={canRestore && <View style={styles.controls}>
        <AppButton themeColors={themeColors} variant="secondary" label={copy('restore')} disabled={busy}
          accessibilityLabel={copy('restore') + ' · ' + time} loading={working === 'restoreBackup:' + backup.id}
          onPress={() => run('restoreBackup', backup)} />
        {owner && <IconButton themeColors={themeColors} icon={Trash} iconColor={themeColors.dangerColor} disabled={busy}
          accessibilityLabel={copy('deleteBackup') + ' · ' + time} tooltip={copy('deleteBackup')}
          loading={working === 'deleteBackup:' + backup.id} onPress={() => run('deleteBackup', backup)} />}
      </View>} />;
  };
  const eventRow = event => {
    const target = event.target && event.action === 'restoreBackup' ? version(event.target) : event.target;
    return <SettingsRow {...row} key={event.id} label={copy('events.' + event.action)}
      value={[actor(event.actor), target].filter(Boolean).join(' → ')} valuePosition="below"
      desc={[classContext(event, lang), stamp(event.at), event.version && version(event.version)].filter(Boolean).join(' · ')} />;
  };
  const saved = !archived && history?.backups.some(backup => !backup.automatic && backup.version === history.sourceVersion);
  const showHistory = expanded && !failure && !!history;

  return <>
    <SettingsGroup themeColors={themeColors}>
      <SettingsRow themeColors={themeColors} icon={ClockCounterClockwise} label={copy('history')}
        desc={archived ? copy('archives') : undefined}
        accessibilityState={{ expanded }} onPress={toggle} disabled={busy} loading={working === 'refresh'}
        trailingAction={showHistory && <IconButton icon={ArrowClockwise} themeColors={themeColors}
          accessibilityLabel={copy('refresh')} disabled={busy} onPress={() => run('refresh')} />} />
    </SettingsGroup>
    {expanded && failure && <View style={styles.error}>
      <Text accessibilityRole="alert" style={{ color: themeColors.dangerColor }}>{t(failure, lang)}</Text>
      <AppButton variant="secondary" themeColors={themeColors} label={copy('refresh')} disabled={busy} onPress={() => run('refresh')} />
    </View>}
    {showHistory && archived && <SettingsGroup themeColors={themeColors}>
      {selected ? <SettingsRow themeColors={themeColors} label={copy('archive')} value={archiveLabel(selected)}
        valuePosition="below" disabled={busy} loading={working === 'chooseArchive'}
        onPress={archives.length > 1 ? () => run('chooseArchive') : undefined} />
        : <SettingsRow {...row} label={copy('no_archives')} />}
    </SettingsGroup>}
    {showHistory && (!archived || selected) && <>
      <TabSwitcher style={styles.tabs} tabs={[{ id: 'backups', label: copy('backups') }, { id: 'events', label: copy('audit') }]}
        activeTab={tab} onTabPress={setTab} themeColors={themeColors} containerBackgroundColor={themeColors.backgroundColor2} />
      {tab === 'backups' ? <SettingsGroup themeColors={themeColors}>
        {!archived && canCreate && <SettingsRow {...row} label={copy(saved ? 'saved' : 'createBackup')} icon={saved ? undefined : Plus}
          desc={copy(owner ? 'scope' : 'editor_scope')} onPress={saved ? undefined : () => run('createBackup')}
          disabled={busy} loading={working === 'createBackup'} />}
        {history.backups.length ? history.backups.map(backupRow) : <SettingsRow {...row} label={copy('no_backups')} />}
      </SettingsGroup> : <SettingsGroup themeColors={themeColors}>
        {history.events.length ? history.events.map(eventRow) : <SettingsRow {...row} label={copy('no_events')} />}
        {!!history.nextCursor && <SettingsRow {...row} label={copy('more')} disabled={busy}
          loading={working === 'more'} onPress={() => run('more')} />}
      </SettingsGroup>}
    </>}
  </>;
}

const styles = StyleSheet.create({
  tabs: { marginBottom: 10 },
  controls: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  error: { gap: 8, marginBottom: 12 },
});
