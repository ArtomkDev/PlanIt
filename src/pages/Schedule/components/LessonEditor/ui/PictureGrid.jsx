import { orbitEnabled } from '../../../../../config/storeEdition.cjs';
import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Check, LockSimple } from 'phosphor-react-native';
import ClassPicture, { ClassPictureBackground } from '../../../../../components/ClassPicture';
import AppButton from '../../../../../components/ui/AppButton';
import { SheetFlatList } from '../../../../../components/ui/BottomSheet';
import SelectionButton from '../../../../../components/ui/SelectionButton';
import { CLASS_PICTURE_PACKS as packs, CLASS_PICTURES, getClassPicture } from '../../../../../config/classPictures';
import { getSafeBottomPadding } from '../../../../../config/layoutMetrics';
import { CONTROL_HEIGHT, RADIUS, SPACE, TYPE } from '../../../../../config/uiTokens';
import { useBottomSheetSurface } from '../../../../../context/BottomSheetSurfaceContext';
import { useScheduleData } from '../../../../../context/ScheduleProvider';
import { triggerHaptic } from '../../../../../utils/haptics';
import { t } from '../../../../../utils/i18n';

const CLASS_PICTURE_PACKS = packs.filter(pack => orbitEnabled || !pack.premium);
const TILE_RATIO = 2.4;
const MIN_COLUMN_WIDTH = 112;
const PACK_HEADER_HEIGHT = 36;

export default function PictureGrid({ currentSubject, onSelect, themeColors, split }) {
  const { lang, canEditPremiumAppearance } = useScheduleData();
  const { bottomInset } = useBottomSheetSurface();
  const [{ width, height }, setLayout] = useState({ width: 0, height: 0 });
  const [preview, setPreview] = useState(null);
  const [hovered, setHovered] = useState(null);
  const saved = getClassPicture(currentSubject.picture, orbitEnabled);
  const selected = split ? saved : preview || saved || CLASS_PICTURES[0];
  const picture = hovered || preview || selected;
  const locked = picture?.premium && !canEditPremiumAppearance;
  const copy = key => t('schedule.lesson_editor.' + key, lang);
  const label = item => [copy('pictures.' + item.id),
    item.premium && !canEditPremiumAppearance && copy('picture_locked')].filter(Boolean).join(' · ');

  const maxColumns = Math.max(2, Math.min(4, Math.floor(width / MIN_COLUMN_WIDTH)));
  const gap = SPACE.xs * 2;
  const scrollPreview = height > 0 && height < (split ? 160 : 232);
  const initialPack = CLASS_PICTURE_PACKS.findIndex(pack => pack.pictures.includes(selected));
  let offset = 0;
  const layouts = CLASS_PICTURE_PACKS.map(({ pictures }, index) => {
    const columns = Math.min(pictures.length, maxColumns);
    const rowHeight = Math.max(CONTROL_HEIGHT.md, Math.round((width / columns - gap) / TILE_RATIO)) + gap;
    const length = PACK_HEADER_HEIGHT + Math.ceil(pictures.length / columns) * rowHeight;
    const layout = { index, offset, length, tile: { width: (100 / columns) + '%', height: rowHeight } };
    offset += length;
    return layout;
  });

  const choose = item => {
    triggerHaptic('selection');
    if (split && (!item.premium || canEditPremiumAppearance)) {
      setPreview(null);
      onSelect({ picture: item.id });
    } else {
      setPreview(item);
    }
  };

  const header = (
    <View style={split && styles.toolbar}>
      <View style={[styles.preview, split && styles.inlinePreview, scrollPreview && styles.shortPreview,
        { backgroundColor: themeColors.backgroundColor2 }]}>
        {picture && <ClassPictureBackground picture={picture} />}
        <Text numberOfLines={split || scrollPreview ? 1 : 2} style={[styles.title, !picture && { color: themeColors.textColor }]}>
          {currentSubject.name}
        </Text>
        {split && locked && <Text style={styles.locked}>{copy('picture_locked')}</Text>}
      </View>
      <View style={styles.actions}>
        {!!saved && <AppButton variant="ghost" label={copy('picture_remove')}
          themeColors={themeColors} onPress={() => { setPreview(null); onSelect({ picture: null }); }} />}
        {!split && <AppButton themeColors={themeColors} icon={locked ? LockSimple : Check} disabled={locked}
          label={locked ? copy('picture_locked') : t('common.done', lang)}
          onPress={() => !locked && onSelect({ picture: picture.id })} />}
      </View>
    </View>
  );

  return <View style={styles.container} onLayout={({ nativeEvent: { layout } }) => setLayout(layout)}>
    {!scrollPreview && header}
    <SheetFlatList key={width ? maxColumns : 0} data={CLASS_PICTURE_PACKS}
      initialNumToRender={4} keyExtractor={pack => pack.id} extraData={selected}
      ListHeaderComponent={scrollPreview ? header : null}
      initialScrollIndex={!scrollPreview && width > 0 && offset > height && initialPack > 0 ? initialPack : undefined}
      getItemLayout={scrollPreview ? undefined : (_, index) => layouts[index]}
      contentContainerStyle={{ paddingBottom: getSafeBottomPadding(bottomInset, 24, 16) }}
      renderItem={({ item: pack, index }) => (
        <View>
          <View style={styles.packHeader}>
            <Text accessibilityRole="header" numberOfLines={1} style={[styles.packTitle, { color: themeColors.textColor }]}>
              {copy('picture_packs.' + pack.id)}
            </Text>
            {pack.premium && !canEditPremiumAppearance && <Text style={[TYPE.caption, { color: themeColors.textColor2 }]}>
              {copy('picture_locked')}
            </Text>}
          </View>
          <View style={styles.grid}>
            {pack.pictures.map(item => {
              const checked = selected === item;
              return <SelectionButton key={item.id} style={[styles.tile, layouts[index].tile]}
                accessibilityRole="radio" accessibilityLabel={label(item)}
                accessibilityState={{ checked }} aria-checked={checked}
                onHoverIn={split ? () => setHovered(item) : undefined}
                onHoverOut={split ? () => setHovered(null) : undefined}
                onPress={() => choose(item)}>
                <View style={[styles.swatch, { backgroundColor: themeColors.backgroundColor2,
                  borderColor: checked || item === hovered ? themeColors.accentColor : 'transparent' }]}>
                  <ClassPicture picture={item} ratio={TILE_RATIO} />
                  {checked && <View style={styles.check}><Check weight="bold" size={16} color="#FFFFFF" /></View>}
                  {item.premium && !canEditPremiumAppearance && <View style={[styles.lock, { backgroundColor: themeColors.backgroundColor }]}>
                    <LockSimple weight="fill" size={13} color={themeColors.textColor2} />
                  </View>}
                </View>
              </SelectionButton>;
            })}
          </View>
        </View>
      )} />
  </View>;
}

const styles = StyleSheet.create({
  container: { flex: 1, minHeight: 0 },
  toolbar: { flexDirection: 'row', alignItems: 'center', marginBottom: SPACE.sm },
  preview: { minHeight: 84, justifyContent: 'center', marginHorizontal: SPACE.xs, padding: SPACE.md,
    borderRadius: RADIUS.card, overflow: 'hidden' },
  inlinePreview: { flex: 1, minHeight: 68 },
  shortPreview: { minHeight: CONTROL_HEIGHT.md, paddingTop: 4, paddingBottom: 4 },
  title: { ...TYPE.subtitle, color: '#FFFFFF', maxWidth: '76%' },
  locked: { ...TYPE.caption, color: '#FFFFFF' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: SPACE.xs, margin: SPACE.xs },
  packHeader: { height: PACK_HEADER_HEIGHT, flexDirection: 'row', alignItems: 'center', paddingHorizontal: SPACE.xs, gap: SPACE.sm },
  packTitle: { ...TYPE.label, flexShrink: 1 },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  tile: { padding: SPACE.xs },
  swatch: { flex: 1, overflow: 'hidden', borderWidth: 2, borderRadius: RADIUS.control },
  check: { position: 'absolute', left: 5, top: 5, borderRadius: 12, padding: 3, backgroundColor: 'rgba(0,0,0,0.6)' },
  lock: { position: 'absolute', right: 5, bottom: 5, borderRadius: 9, padding: 2 },
});
