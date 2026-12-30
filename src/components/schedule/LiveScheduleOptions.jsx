import React, { useState } from 'react';
import { View, Text } from 'react-native';
import AppButton from '../ui/AppButton';
import AppSwitch from '../ui/AppSwitch';
import AppTextInput from '../ui/AppTextInput';
import SettingsRow from '../ui/SettingsKit/SettingsRow';
import { t } from '../../utils/i18n';
import useGuestSignIn from '../../hooks/useGuestSignIn';
import { prepareSharedScheduleImport } from '../../services/shareService';

export default function LiveScheduleOptions({ share, includeTasks, onChange, onFollow, onSignIn, onRefresh, disabled, loading, lang, themeColors }) {
  const guestSignIn = useGuestSignIn();
  const [signInError, setSignInError] = useState(false);
  const [comment, setComment] = useState('');
  const { access, allowTasks, requireApproval } = share;
  const signIn = async () => {
    if (onSignIn) return onSignIn();
    setSignInError(false);
    try {
      await prepareSharedScheduleImport(share.id, { stage: 'auth', authView: 'signin', scope: null, follow: true });
      await guestSignIn();
    } catch {
      setSignInError(true);
    }
  };
  const message = key => <Text accessibilityLiveRegion="polite"
    style={{ color: themeColors.textColor2, fontSize: 15, lineHeight: 21 }}>{t(key, lang)}</Text>;
  const button = (key, onPress) => <AppButton fullWidth label={t(key, lang)} themeColors={themeColors}
    disabled={disabled || !onPress} loading={loading} onPress={onPress} />;
  const request = requireApproval && (access === 'request' || access === 'declined');
  const identityNotice = share.live ? 'share.collaboration.identity_notice' : 'share.identity_notice';
  const follow = () => onFollow(request ? comment.trim() || undefined : undefined);
  return <View style={{ alignSelf: 'stretch', gap: 12 }}>
    {access === 'signin' ? <>
      {message(share.live ? 'share.follow_session' : 'share.view_sign_in')}
      {signInError && message('common.action_failed')}
      {button('settings.layer.sign_in', (onSignIn || guestSignIn) && signIn)}
    </> : access === 'blocked' ? message('share.blocked') : access === 'pending' && requireApproval ? <>
      {message(share.live ? 'share.request_pending' : 'share.copy_pending')}
      {button('share.check_request', onRefresh)}
    </> : <>
      {access === 'declined' && message('share.request_declined')}
      {access !== 'owner' && message(access === 'active' ? 'share.live_hint' : identityNotice)}
      {allowTasks && <SettingsRow themeColors={themeColors} label={t('share.follow_tasks', lang)}
        disabled={disabled} showCaret={false} accessibilityRole="switch" accessibilityState={{ checked: includeTasks, disabled }}
        aria-checked={includeTasks} onPress={() => onChange(!includeTasks)} rightContentPointerEvents="none"
        rightContent={<AppSwitch interactive={false} themeColors={themeColors} value={includeTasks}
          disabled={disabled} onValueChange={onChange} />} />}
      {request && <View style={{ gap: 6 }}>
        <Text style={{ color: themeColors.textColor, fontSize: 15, fontWeight: '600' }}>
          {t('share.request_comment', lang)}
        </Text>
        <AppTextInput multiline maxLength={300} editable={!disabled} value={comment} onChangeText={setComment}
          accessibilityLabel={t('share.request_comment', lang)} placeholder={t('share.request_comment_example', lang)}
          style={{ minHeight: 88, maxHeight: 160, padding: 12, textAlignVertical: 'top', fontSize: 16,
            backgroundColor: themeColors.backgroundColor2, borderWidth: 1, borderColor: themeColors.borderColor, borderRadius: 14 }} />
      </View>}
      {access !== 'owner' && button(request ? 'share.request_access' : access === 'active' ? 'share.open_live' : 'share.follow', follow)}
    </>}
  </View>;
}
