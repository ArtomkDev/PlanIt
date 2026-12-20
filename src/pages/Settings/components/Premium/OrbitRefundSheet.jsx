import React, { useEffect, useRef, useState } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import { CheckCircleIcon, CircleIcon, Receipt } from 'phosphor-react-native';
import AppButton from '../../../../components/ui/AppButton';
import BottomSheet, { SheetScrollView } from '../../../../components/ui/BottomSheet';
import CloseButton from '../../../../components/ui/CloseButton';
import SettingsGroup from '../../../../components/ui/SettingsKit/SettingsGroup';
import SettingsRow from '../../../../components/ui/SettingsKit/SettingsRow';
import { SPACE, SURFACE, TYPE } from '../../../../config/uiTokens';
import { manageWebSubscription, openPaddleTab, requestPremiumAccess, takeRefundReturn } from '../../../../services/accountAccessService';
import { getLocale, t } from '../../../../utils/i18n';

const reasons = ['accidental', 'technical', 'expectations', 'other'];

function paymentLabel({ amount, currency, paidAt }, lang) {
  const locale = getLocale(lang);
  const money = new Intl.NumberFormat(locale, { style: 'currency', currency, currencyDisplay: 'code' });
  const units = 10 ** money.resolvedOptions().maximumFractionDigits;
  const date = new Date(paidAt).toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric' });
  return t('premium.refund_payment', lang, { price: money.format(amount / units), date });
}

export default function OrbitRefundSheet({ uid, lang, colors, onClose }) {
  const sheet = useRef(null);
  const submitting = useRef(false);
  const mounted = useRef(false);
  const [data, setData] = useState(null);
  const [reason, setReason] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState('checking');
  const [attempt, setAttempt] = useState(0);
  const payment = data?.payment;
  const copy = key => t('premium.refund_' + key, lang);
  const title = copy('title');
  const hint = [TYPE.caption, { color: colors.textColor2 }];
  const close = () => sheet.current?.dismiss();
  const card = { backgroundColor: colors.backgroundColor2, borderRadius: colors.radius ?? 12, overflow: 'hidden' };

  useEffect(() => {
    let active = true;
    mounted.current = true;
    setBusy('checking');
    setError(null);
    setReason(null);
    setData(null);
    requestPremiumAccess(uid, 'refundPreview').then(result => {
      if (active) setData(result);
    }).catch(() => {
      if (active) setError('load_error');
    }).finally(() => {
      if (active) setBusy(null);
    });
    return () => { active = false; mounted.current = false; };
  }, [uid, attempt]);

  const cancelRenewal = async tab => {
    setBusy('cancel');
    setError(null);
    try {
      await manageWebSubscription(uid, 'cancelWeb', payment.id, tab);
    } catch (failure) {
      takeRefundReturn();
      if (mounted.current) setError(failure.message === 'portal_blocked' ? 'portal_blocked' : 'cancel_error');
    } finally {
      if (mounted.current) setBusy(null);
    }
  };

  useEffect(() => {
    const refresh = () => {
      if (takeRefundReturn() || payment?.status === 'waiting') setAttempt(value => value + 1);
    };
    const browser = window;
    browser.addEventListener('pageshow', refresh);
    browser.addEventListener('focus', refresh);
    return () => {
      browser.removeEventListener('pageshow', refresh);
      browser.removeEventListener('focus', refresh);
    };
  }, [payment?.status]);

  const submit = async renewal => {
    if (submitting.current || busy || !reason || !payment || payment.status) return;
    submitting.current = true;
    setBusy(renewal);
    setError(null);
    let tab;
    try {
      if (renewal === 'stop') tab = openPaddleTab();
      const result = await requestPremiumAccess(uid, 'requestRefund', payment.id, { reason, renewal });
      if (!mounted.current) return;
      setData({ ...data, payment: result.payment });
      if (tab && result.payment.status === 'waiting') {
        await cancelRenewal(tab);
        tab = null;
      }
    } catch (failure) {
      if (mounted.current) setError(failure.message === 'portal_blocked' ? 'portal_blocked' : 'submit_error');
    } finally {
      tab?.close();
      submitting.current = false;
      if (mounted.current) setBusy(null);
    }
  };

  const support = () => Linking.openURL('https://paddle.net/').catch(() => setError('support_error'));
  const showForm = payment && !payment.status && (!error || error === 'support_error' || error === 'portal_blocked');
  const deadline = showForm && payment.automaticUntil && new Intl.DateTimeFormat(getLocale(lang), {
    day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit',
    fractionalSecondDigits: 3, timeZoneName: 'short',
  }).format(payment.automaticUntil);
  const renewing = payment?.renewal === 'on';
  const renewalDate = renewing && new Date(payment.renewalAt).toLocaleDateString(getLocale(lang),
    { day: 'numeric', month: 'long', year: 'numeric' });
  const action = (key, renewal, variant = 'primary') => <AppButton themeColors={colors} label={copy(key)}
    variant={variant} fullWidth disabled={!!busy || !reason} loading={busy === renewal}
    onPress={() => submit(renewal)} />;
  return <BottomSheet ref={sheet} onClose={onClose} maxWidth={SURFACE.dialogWidth.md}
    onRequestClose={() => { if (!submitting.current) close(); }} closeOnBackdropPress={!submitting.current}
    accessibilityLabel={title} backgroundColor={colors.backgroundColor}>
    <View style={styles.header}>
      <Text accessibilityRole="header" style={[styles.title, { color: colors.textColor }]}>{title}</Text>
      <CloseButton themeColors={colors} disabled={submitting.current} onPress={close} />
    </View>
    <SheetScrollView style={styles.scroll} contentContainerStyle={styles.body}>
      {payment && <View style={card}>
        <SettingsRow icon={Receipt} themeColors={colors} label={paymentLabel(payment, lang)}
          desc={copy(payment.status || 'latest')} showCaret={false} />
      </View>}
      {payment && <Text accessibilityLiveRegion="polite" style={[TYPE.label, { color: colors.textColor }]}>
        {renewing ? t('premium.refund_renewal', lang, { date: renewalDate }) : copy(payment.renewal)}
      </Text>}
      {showForm && <>
        <View accessibilityRole="radiogroup" accessibilityLabel={copy('reason')}>
          <Text style={[TYPE.section, styles.reason, { color: colors.textColor2 }]}>{copy('reason')}</Text>
          <View style={card}>
            {reasons.map(key => <SettingsRow key={key} themeColors={colors} label={copy(key)}
              accessibilityRole="radio" accessibilityState={{ checked: reason === key }}
              showCaret={false} disabled={!!busy} onPress={() => setReason(key)}
              rightContent={reason === key ? <CheckCircleIcon size={22} weight="fill" color={colors.accentTextColor} />
                : <CircleIcon size={22} color={colors.textColor2} />} />)}
          </View>
        </View>
        {!!deadline && <Text style={hint}>{t('premium.refund_deadline', lang, { deadline })}</Text>}
        <Text style={hint}>{copy('terms')}{renewing && ' ' + copy('cancel_hint')}</Text>
        {renewing && action('stop', 'stop')}
        {payment.renewal === 'off' ? action('send', 'off')
          : action(renewing ? 'keep' : 'unchanged', 'keep', 'secondary')}
      </>}
      {renewing && payment.status && <AppButton themeColors={colors} fullWidth disabled={!!busy}
        loading={busy === 'cancel'} label={copy('cancel')} onPress={() => cancelRenewal()} />}
      {data && !payment && !data.history.length && <Text style={hint}>{copy('empty')}</Text>}
      {!!data?.history.length && <SettingsGroup title={copy('history')} themeColors={colors}>
        {data.history.map(item => <SettingsRow key={item.requestedAt} themeColors={colors}
          label={paymentLabel(item, lang)} desc={copy(item.status)} showCaret={false} />)}
      </SettingsGroup>}
      {error && <Text accessibilityRole="alert" style={[TYPE.body, { color: colors.dangerColor }]}>{error === 'portal_blocked' ? t('premium.portal_blocked', lang) : copy(error)}</Text>}
      {!showForm && <AppButton label={copy(busy === 'checking' ? 'checking' : 'refresh')} variant="secondary"
        themeColors={colors} fullWidth disabled={!!busy} loading={busy === 'checking'} onPress={() => setAttempt(value => value + 1)} />}
      {!busy && <>
        <Text style={hint}>{copy('support_hint')}</Text>
        <AppButton label={copy('support')} themeColors={colors} variant="ghost" fullWidth onPress={support} />
      </>}
    </SheetScrollView>
  </BottomSheet>;
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: SPACE.lg, paddingVertical: SPACE.sm },
  title: { ...TYPE.title, flex: 1 },
  scroll: { flexShrink: 1 },
  reason: { marginTop: SPACE.xs, marginBottom: SPACE.xs },
  body: { paddingHorizontal: SPACE.lg, paddingBottom: SPACE.xl, gap: SPACE.sm },
});
