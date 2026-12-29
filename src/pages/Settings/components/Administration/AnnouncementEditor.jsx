import React, { useState } from 'react';
import { Image, Platform, StyleSheet, Text, View } from 'react-native';
import AppButton from '../../../../components/ui/AppButton';
import TextInput from '../../../../components/ui/AppTextInput';
import AnnouncementDetails from '../../../../components/AnnouncementDetails';
import { RADIUS, SPACE, TYPE } from '../../../../config/uiTokens';
import { SUPPORTED_LANGUAGES, t } from '../../../../utils/i18n';
import {
  DURATIONS, LINKS, MAX_TITLE, MAX_BODY, MAX_ALT, validDraft, validImage,
} from '../../../../../functions/src/announcementContract.cjs';

// Opening the native photo library can background the app and lock the owner session.
async function pickImage() {
  const { launchImageLibraryAsync } = require('expo-image-picker');
  const { manipulateAsync, SaveFormat } = require('expo-image-manipulator');
  const selection = await launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1 });
  if (selection.canceled) return;
  const { uri, width, height, mimeType } = selection.assets[0];
  try {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(mimeType) || !width || !height || width * height > 25_000_000) {
      throw new Error('announcement_image_invalid');
    }
    const resize = Math.max(width, height) > 960 ? [{ resize: width > height ? { width: 960 } : { height: 960 } }] : [];
    const photo = await manipulateAsync(uri, resize, { compress: 0.75, format: SaveFormat.JPEG, base64: true });
    if (photo.uri.startsWith('blob:') && photo.uri !== uri) URL.revokeObjectURL(photo.uri);
    if (!validImage(photo.base64)) throw new Error('announcement_image_invalid');
    return photo.base64;
  } finally {
    if (uri.startsWith('blob:')) URL.revokeObjectURL(uri);
  }
}

export function AnnouncementPreview({ item, copy, themeColors, lang }) {
  const caption = [TYPE.caption, { color: themeColors.textColor2 }];
  const color = { color: themeColors.textColor };
  return <>
    {Object.entries(item.translations).map(([code, translation]) => {
      const language = SUPPORTED_LANGUAGES.find(entry => entry.code === code);
      return <View key={code} style={styles.stack}>
        <Text style={caption}>{language?.label ?? code}</Text>
        <Text style={[TYPE.label, color]}>{translation.title}</Text>
        <Text style={[TYPE.body, color]}>{translation.body}</Text>
        {translation.alt && <Text style={caption}>{translation.alt}</Text>}
      </View>;
    })}
    {item.link === 'store' && Platform.OS === 'web' && <Text style={caption}>{copy('destination_store')}</Text>}
    <AnnouncementDetails item={item} preview lang={lang} themeColors={themeColors} />
    {item.id && <Text selectable style={caption}>{copy('announcement_id')} · {item.id}</Text>}
  </>;
}

export default function AnnouncementEditor({ copy, themeColors, lang, pending, run, feedback, onCancel }) {
  const [translations, setTranslations] = useState({});
  const [image, setImage] = useState(null);
  const [imageError, setImageError] = useState(false);
  const [picking, setPicking] = useState(false);
  const [days, setDays] = useState(7);
  const [link, setLink] = useState('none');
  const [preview, setPreview] = useState(null);
  const busy = !!pending || picking;
  const button = { themeColors, disabled: busy };
  const caption = [TYPE.caption, { color: themeColors.textColor2 }];
  const label = [TYPE.label, { color: themeColors.textColor }];
  const input = [styles.input, { color: themeColors.textColor, borderColor: themeColors.borderColor }];
  const draft = { days, link, ...(image && { image }), translations: {} };
  for (const { code } of SUPPORTED_LANGUAGES) {
    const item = translations[code] || {};
    draft.translations[code] = {
      title: item.title?.trim() || '', body: item.body?.trim() || '', ...(image && { alt: item.alt?.trim() || '' }),
    };
  }
  const valid = validDraft(draft);
  const select = async () => {
    setImageError(false);
    if (image) return setImage(null);
    setPicking(true);
    try {
      const chosen = await pickImage();
      if (chosen) setImage(chosen);
    } catch {
      setImageError(true);
    } finally {
      setPicking(false);
    }
  };

  if (preview) {
    const approved = preview.draft;
    return <>
      <Text accessibilityRole="header" style={label}>{copy('announcement_preview')}</Text>
      <AnnouncementPreview item={approved} {...{ copy, themeColors, lang }} />
      <Text style={caption}>{copy('announcement_audience')} · {copy('day_count', { count: approved.days })}</Text>
      {feedback}
      <AppButton {...button} label={copy('publishAnnouncement')} loading={pending === 'publishAnnouncement'}
        onPress={() => run('publishAnnouncement', { announcementId: preview.id },
          SUPPORTED_LANGUAGES.map(({ code }) => approved.translations[code].title).join('\n'))} />
      <AppButton {...button} variant="secondary" label={t('common.edit', lang)} onPress={() => setPreview(null)} />
    </>;
  }

  return <>
    {SUPPORTED_LANGUAGES.map(({ code, label: language }) => {
      const field = (name, maxLength) => {
        const title = copy('announcement_' + name);
        return <TextInput value={translations[code]?.[name] ?? ''} autoComplete="off" maxLength={maxLength}
          multiline={name === 'body'} editable={!busy} style={[input, name === 'body' && styles.body]}
          placeholder={title} placeholderTextColor={themeColors.textColor2} accessibilityLabel={language + ' · ' + title}
          onChangeText={text => setTranslations(current => ({ ...current, [code]: { ...current[code], [name]: text } }))} />;
      };
      return <View key={code} style={styles.stack}>
        <Text accessibilityRole="header" style={label}>{language}</Text>
        {field('title', MAX_TITLE)}
        {field('body', MAX_BODY)}
        {!!image && field('alt', MAX_ALT)}
      </View>;
    })}
    {!!image && <Image resizeMode="contain" source={{ uri: 'data:image/jpeg;base64,' + image }}
      accessible={false} style={styles.image} />}
    {Platform.OS === 'web' && <AppButton {...button} variant="secondary" loading={picking} onPress={select}
      label={copy(image ? 'remove_announcement_image' : 'add_announcement_image')} />}
    {imageError && <Text accessibilityRole="alert" style={[TYPE.caption, { color: themeColors.dangerColor }]}>
      {copy('announcement_image_invalid')}
    </Text>}
    <Text style={label}>{copy('announcement_link')}</Text>
    <View style={styles.options}>
      {LINKS.map(value => <AppButton key={value} {...button} style={styles.option}
        label={copy('destination_' + value)} variant={link === value ? 'primary' : 'secondary'}
        accessibilityState={{ selected: link === value, disabled: busy }} onPress={() => setLink(value)} />)}
    </View>
    <Text style={label}>{copy('announcement_duration')}</Text>
    <View style={styles.options}>
      {DURATIONS.map(count => <AppButton key={count} {...button} style={styles.option}
        label={copy('day_count', { count })} variant={days === count ? 'primary' : 'secondary'}
        accessibilityState={{ selected: days === count, disabled: busy }} onPress={() => setDays(count)} />)}
    </View>
    {!valid && <Text style={caption}>{copy('announcement_requirements')}</Text>}
    <Text style={caption}>{copy('announcement_moderation')}</Text>
    {feedback}
    <AppButton {...button} disabled={busy || !valid} label={copy('reviewAnnouncement')}
      loading={pending === 'reviewAnnouncement'} onPress={async () => {
        if (valid) setPreview(await run('reviewAnnouncement', { draft }));
      }} />
    <AppButton {...button} variant="ghost" label={t('common.cancel', lang)} onPress={onCancel} />
  </>;
}

const styles = StyleSheet.create({
  stack: { gap: SPACE.sm, marginBottom: SPACE.xs },
  input: { ...TYPE.body, borderRadius: RADIUS.button, borderWidth: 1, minHeight: 44, paddingHorizontal: SPACE.md },
  body: { minHeight: 96, textAlignVertical: 'top', paddingVertical: SPACE.sm },
  options: { flexDirection: 'row', gap: SPACE.xs, flexWrap: 'wrap' },
  option: { flexGrow: 1 },
  image: { width: '100%', aspectRatio: 1.6, borderRadius: RADIUS.small },
});
