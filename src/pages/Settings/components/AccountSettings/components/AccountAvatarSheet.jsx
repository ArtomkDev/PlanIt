import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { ArrowLeft, Images, ImageSquare, Trash } from 'phosphor-react-native';
import BottomSheet, { SheetFlatList, SheetScrollView } from '../../../../../components/ui/BottomSheet';
import { GoogleIcon } from '../../../../../components/ui/BrandIcons';
import CloseButton from '../../../../../components/ui/CloseButton';
import IconButton from '../../../../../components/ui/IconButton';
import MorphingLoader from '../../../../../components/ui/MorphingLoader';
import SettingsGroup from '../../../../../components/ui/SettingsKit/SettingsGroup';
import SettingsRow from '../../../../../components/ui/SettingsKit/SettingsRow';
import { auth } from '../../../../../config/firebase';
import { RADIUS, SPACE, SURFACE, TYPE } from '../../../../../config/uiTokens';
import { refreshAccountProfile, setAvatarPreview } from '../../../../../hooks/useAccountProfile';
import {
  cropAccountAvatar, pickAccountAvatar, readGoogleAvatar, readLibraryAvatar, releaseAvatarImage, uploadAccountAvatar,
} from '../../../../../services/accountAvatarService';
import { getAttachmentCacheState, isImageAttachment, normalizeAttachmentLibrary } from '../../../../../services/attachmentService';
import { t } from '../../../../../utils/i18n';
import AvatarCropEditor from './AvatarCropEditor';

const photoErrors = {
  rejected: 'photo_rejected',
  avatar_blocked: 'photo_blocked',
  too_many_requests: 'photo_limit',
  no_google_photo: 'photo_google_missing',
  invalid_image: 'photo_invalid',
};

function LibraryPhoto({ file, colors, busy, loading, onPress }) {
  const [cached, setCached] = useState(null);
  const embedded = file.imagePreview?.uri;
  useEffect(() => {
    let active = true;
    getAttachmentCacheState(file, { includeUri: true }).then(state => {
      if (active && ['local', 'source'].includes(state.status)) setCached({ file, uri: state.uri });
    }).catch(() => {});
    return () => { active = false; };
  }, [file]);
  const uri = (cached?.file === file && cached.uri) || embedded;
  return <Pressable accessibilityRole="button" accessibilityLabel={file.name}
    accessibilityState={{ disabled: busy, busy: loading }} disabled={busy} onPress={onPress}
    style={({ pressed }) => [styles.tile, pressed && styles.pressed]}>
    <View style={[styles.thumbnail, { backgroundColor: colors.backgroundColor3 }]}>
      <ImageSquare size={24} color={colors.textColor2} />
      {!!uri && <Image source={{ uri }} contentFit="cover" style={StyleSheet.absoluteFill} />}
      {loading && <View style={[StyleSheet.absoluteFill, styles.loading, { backgroundColor: colors.scrimColor }]}>
        <MorphingLoader size={28} />
      </View>}
    </View>
    <Text numberOfLines={1} ellipsizeMode="middle" style={[TYPE.caption, { color: colors.textColor }]}>{file.name}</Text>
  </Pressable>;
}

export default function AccountAvatarSheet({ uid, fileLibrary, hasGooglePhoto, hasPhoto, previewing, colors, lang, onClose, onRemove }) {
  const sheet = useRef(null);
  const active = useRef(true);
  const pending = useRef(null);
  const removeAfterClose = useRef(false);
  const [inLibrary, setInLibrary] = useState(false);
  const [photo, setPhoto] = useState(null);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const [errorHeight, setErrorHeight] = useState(0);
  const photos = useMemo(() => normalizeAttachmentLibrary(fileLibrary).filter(file => isImageAttachment(file)
    && (!file.storagePath || file.storagePath.startsWith(`users/${uid}/attachments/`)))
    .sort((left, right) => right.createdAt - left.createdAt), [fileLibrary, uid]);
  const copy = key => t('settings.account_settings.' + key, lang);
  const title = copy(photo ? 'photo_preview' : inLibrary ? 'photo_library_title' : hasPhoto ? 'photo_change' : 'photo_add');
  const saving = !!photo && !!busy;
  const current = () => active.current && auth.currentUser?.uid === uid;

  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  useEffect(() => () => { if (photo) void releaseAvatarImage(photo); }, [photo]);

  const dismiss = () => {
    active.current = false;
    sheet.current?.close();
  };
  const handleClose = () => {
    onClose();
    if (removeAfterClose.current && auth.currentUser?.uid === uid) onRemove();
  };
  const back = () => {
    if (pending.current) return;
    setError(null);
    if (photo) setPhoto(null);
    else setInLibrary(false);
  };
  const run = async (operation, task, fallback) => {
    if (pending.current || !current()) return;
    pending.current = operation;
    setBusy(operation);
    setError(null);
    try {
      await task();
    } catch (reason) {
      if (current()) setError(photoErrors[reason.message] ?? fallback);
    } finally {
      pending.current = null;
      if (current()) setBusy(null);
    }
  };
  const select = (key, read) => run(key, async () => {
    const image = await read();
    if (!image) return;
    if (current()) setPhoto(image);
    else await releaseAvatarImage(image);
  }, 'photo_read_failed');
  const save = crop => run('save', async () => {
    await uploadAccountAvatar(photo, crop, uid);
    if (previewing) setAvatarPreview(uid, null);
    refreshAccountProfile();
    if (current()) dismiss();
  }, 'photo_failed');
  const preview = typeof __DEV__ !== 'undefined' && __DEV__ ? crop => run('preview', async () => {
    const jpeg = await cropAccountAvatar(photo, crop);
    if (!current()) return;
    setAvatarPreview(uid, jpeg);
    dismiss();
  }, 'photo_invalid') : null;

  const baseHeight = photo ? 565 + (preview ? 52 : 0) : inLibrary ? 560
    : 238 + (hasPhoto ? 62 : 0) + (hasGooglePhoto ? 62 : 0);
  const header = <View style={styles.header}>
    {(photo || inLibrary) && <IconButton icon={ArrowLeft} accessibilityLabel={t('common.back', lang)}
      themeColors={colors} disabled={!!busy} onPress={back} />}
    <Text accessibilityRole="header" style={[TYPE.title, styles.title, { color: colors.textColor }]}>{title}</Text>
    <CloseButton themeColors={colors} variant="plain" disabled={saving} onPress={dismiss} />
  </View>;
  const option = (key, label, icon, onPress) => <SettingsRow label={copy(label)} icon={icon} themeColors={colors}
    iconBgColor={key === 'google' ? 'transparent' : undefined} disabled={!!busy} accessibilityState={{ busy: busy === key }}
    showCaret={busy !== key} rightContent={busy === key ? <MorphingLoader size={20} /> : undefined} onPress={onPress} />;

  return <BottomSheet ref={sheet} onClose={handleClose} onRequestClose={() => { if (!saving) dismiss(); }}
    enablePanDownToClose={!saving} closeOnBackdropPress={!saving} header={header} accessibilityLabel={title}
    backgroundColor={colors.backgroundColor2} handleColor={colors.textColor2} maxWidth={SURFACE.dialogWidth.sm}
    snapPoints={[baseHeight + (error ? errorHeight : 0)]}>
    {error && <Text accessibilityRole="alert" accessibilityLiveRegion="assertive"
      onLayout={event => setErrorHeight(Math.ceil(event.nativeEvent.layout.height))}
      style={[TYPE.caption, styles.error, { color: colors.dangerColor }]}>{copy(error)}</Text>}
    {photo ? <AvatarCropEditor key={photo.uri} source={photo} colors={colors} lang={lang} busy={saving}
      onSave={save} onPreview={preview} previewBusy={busy === 'preview'}
      onImageError={() => setError('photo_invalid')} /> : inLibrary ? (
      <SheetFlatList data={photos} keyExtractor={item => item.id} numColumns={3} contentContainerStyle={styles.content}
        columnWrapperStyle={styles.gridRow}
        ListEmptyComponent={<Text style={[TYPE.body, { color: colors.textColor2 }]}>{t('settings.files.empty_photos_title', lang)}</Text>}
        renderItem={({ item }) => <LibraryPhoto file={item} colors={colors} busy={!!busy} loading={busy === item.id}
          onPress={() => select(item.id, () => readLibraryAvatar(item))} />} />
    ) : <SheetScrollView contentContainerStyle={styles.content}>
      <SettingsGroup themeColors={colors}>
        {option('device', 'photo_device', ImageSquare, () => select('device', pickAccountAvatar))}
        {option('library', 'photo_from_library', Images, () => { setError(null); setInLibrary(true); })}
        {hasGooglePhoto && option('google', 'photo_google', GoogleIcon, () => select('google', readGoogleAvatar))}
        {hasPhoto && <SettingsRow icon={Trash} themeColors={colors} disabled={!!busy}
          label={copy(previewing ? 'photo_clear_preview' : 'photo_remove')} danger showCaret={false} onPress={() => {
            if (previewing) setAvatarPreview(uid, null);
            else removeAfterClose.current = true;
            dismiss();
          }} />}
      </SettingsGroup>
    </SheetScrollView>}
  </BottomSheet>;
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: SPACE.lg, gap: SPACE.sm },
  title: { flex: 1 },
  content: { paddingHorizontal: SPACE.lg, paddingTop: SPACE.sm, paddingBottom: SPACE.xl, gap: SPACE.md },
  gridRow: { gap: SPACE.md },
  tile: { flexBasis: '30%', flexGrow: 1, maxWidth: '32%', minWidth: 0, gap: SPACE.xs },
  pressed: { opacity: 0.72 },
  thumbnail: { aspectRatio: 1, borderRadius: RADIUS.card, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  loading: { alignItems: 'center', justifyContent: 'center' },
  error: { flexShrink: 0, paddingHorizontal: SPACE.lg, paddingVertical: SPACE.sm },
});
