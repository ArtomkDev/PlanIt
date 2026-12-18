import React, { useState } from 'react';
import { Flag } from 'phosphor-react-native';
import { useAppDialog } from '../../context/AppDialogContext';
import useAccountProfile from '../../hooks/useAccountProfile';
import { reportAccountAvatar } from '../../services/accountAvatarService';
import { t } from '../../utils/i18n';
import { getAvatarOwner } from '../ui/AccountAvatar';
import IconButton from '../ui/IconButton';

// Anyone signed in can report another account's photo. Several distinct reports hide it until it is reviewed.
export default function ReportPhotoButton({ photoURL, name, lang, themeColors }) {
  const profile = useAccountProfile();
  const dialog = useAppDialog();
  const [sending, setSending] = useState(false);
  const owner = getAvatarOwner(photoURL);
  if (!profile || !owner || owner === profile.uid) return null;

  const label = t('share.report_photo', lang);
  const report = async () => {
    const confirmed = await dialog.confirm({
      title: t('share.report_photo_title', lang, { name }),
      message: t('share.report_photo_message', lang),
      confirmLabel: t('share.report_photo_confirm', lang),
      destructive: true,
    });
    if (!confirmed) return;
    setSending(true);
    try {
      await reportAccountAvatar(photoURL);
      dialog.alert({ title: t('share.report_photo_sent', lang) });
    } catch {
      dialog.alert({ title: t('common.error', lang), message: t('share.report_photo_failed', lang) });
    } finally {
      setSending(false);
    }
  };

  return (
    <IconButton icon={Flag} themeColors={themeColors} iconColor={themeColors.textColor2} loading={sending} disabled={sending}
      accessibilityLabel={label + ' · ' + name} tooltip={label} onPress={report} />
  );
}
