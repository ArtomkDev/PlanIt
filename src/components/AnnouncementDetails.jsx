import React, { useEffect, useState } from 'react';
import { Image, Linking, Platform, StyleSheet, Text, View } from 'react-native';
import { APP_STORE_URL, GOOGLE_PLAY_URL } from '../config/storeLinks.cjs';
import { RADIUS, SPACE, TYPE } from '../config/uiTokens';
import { WEBSITE_URL } from '../config/website.cjs';
import { loadAnnouncementImage } from '../services/announcementService';
import { normalizeLanguage, t } from '../utils/i18n';
import { getLegalDocumentBrowserUrl } from '../utils/legalDocumentLinks';
import AppButton from './ui/AppButton';

const store = Platform.OS === 'ios' ? APP_STORE_URL : Platform.OS === 'android' ? GOOGLE_PLAY_URL : null;

export function getAnnouncementCopy(item, lang) {
  return item.translations[normalizeLanguage(lang)] ?? item.translations.en;
}

function announcementLink(link, lang) {
  if (link === 'store' && store) return { url: store, label: t('settings.notifications.link_store', lang) };
  if (link === 'website' || link === 'store') {
    return { url: WEBSITE_URL + '/' + normalizeLanguage(lang), label: t('settings.notifications.link_website', lang) };
  }
  if (link === 'privacy') {
    return { url: getLegalDocumentBrowserUrl('privacy', lang), label: t('settings.notifications.link_privacy', lang) };
  }
  return null;
}

function AnnouncementImage({ id, preview, alt, themeColors }) {
  const [image, setImage] = useState(preview);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (preview) return;
    let active = true;
    loadAnnouncementImage(id).then(value => {
      if (active) setImage(value);
    }, () => {
      if (active) setFailed(true);
    });
    return () => { active = false; };
  }, [id, preview]);

  if (failed) return <Text style={[TYPE.caption, { color: themeColors.textColor2 }]}>{alt}</Text>;
  return <Image source={image ? { uri: 'data:image/jpeg;base64,' + image } : undefined}
    style={[styles.image, { backgroundColor: themeColors.backgroundColor }]}
    accessible accessibilityLabel={alt} resizeMode="contain" onError={() => setFailed(true)} />;
}

export default function AnnouncementDetails({ item, lang, themeColors, preview = false }) {
  const [failed, setFailed] = useState(false);
  const link = announcementLink(item.link, lang);
  const copy = getAnnouncementCopy(item, lang);
  if (!item.hasImage && !item.image && !link) return null;
  return <View style={styles.details}>
    {(item.hasImage || item.image) && <AnnouncementImage key={item.id} id={item.id} preview={item.image}
      alt={copy.alt} themeColors={themeColors} />}
    {link && (preview
      ? <Text style={[TYPE.caption, { color: themeColors.accentTextColor }]}>{link.label} · {link.url}</Text>
      : <AppButton label={link.label} variant="tinted" themeColors={themeColors}
        onPress={() => {
          setFailed(false);
          Linking.openURL(link.url).catch(() => setFailed(true));
        }} />)}
    {failed && <Text accessibilityRole="alert" style={[TYPE.caption, { color: themeColors.dangerColor }]}>
      {t('settings.about_screen.link_open_failed', lang)}
    </Text>}
  </View>;
}

const styles = StyleSheet.create({
  details: { gap: SPACE.sm, marginTop: SPACE.sm },
  image: { width: '100%', aspectRatio: 1.6, borderRadius: RADIUS.small },
});
