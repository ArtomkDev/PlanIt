import React, { useEffect, useState } from 'react';
import { Text } from 'react-native';
import { ArrowClockwise, Check, Copy, IdentificationCard } from 'phosphor-react-native';
import * as Clipboard from 'expo-clipboard';
import IconButton from '../../../../../components/ui/IconButton';
import SettingsRow from '../../../../../components/ui/SettingsKit/SettingsRow';
import { useAccountAccess } from '../../../AccountAccessContext';
import { getLocale, t } from '../../../../../utils/i18n';

export default function PublicIdRow({ lang, themeColors }) {
  const { account, failed, retry } = useAccountAccess();
  const publicId = account?.publicId;
  const [feedback, setFeedback] = useState(null);
  const copy = key => t('settings.account_settings.' + key, lang);

  useEffect(() => {
    if (feedback !== 'copied') return;
    const timer = setTimeout(() => setFeedback(null), 2500);
    return () => clearTimeout(timer);
  }, [feedback]);

  const copyId = async () => {
    try {
      const copied = await Clipboard.setStringAsync(publicId);
      setFeedback(copied === false ? 'failed' : 'copied');
    } catch {
      setFeedback('failed');
    }
  };
  const action = failed ? t('common.retry', lang) : copy('copy_id');
  return <>
    <SettingsRow icon={IdentificationCard} label={copy('public_id')} themeColors={themeColors}
      valuePosition="below" value={publicId ? <Text selectable>{publicId}</Text> : failed ? null : '\u00a0'}
      desc={failed ? copy('id_failed') : feedback && <Text accessibilityLiveRegion="polite">
        {feedback === 'copied' ? t('common.copied', lang) : copy('copy_id_failed')}
      </Text>}
      rightContent={<IconButton themeColors={themeColors} icon={failed ? ArrowClockwise : feedback === 'copied' ? Check : Copy}
        loading={!failed && !publicId} accessibilityLabel={action} tooltip={action}
        onPress={failed ? retry : copyId} />} />
    {account?.restrictedUntil > Date.now() && <SettingsRow themeColors={themeColors}
      label={copy('restricted')} desc={t('settings.account_settings.restriction_notice', lang, {
        time: new Date(account.restrictedUntil).toLocaleString(getLocale(lang)),
      })} />}
  </>;
}
