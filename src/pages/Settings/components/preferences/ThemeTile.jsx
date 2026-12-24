import React, { forwardRef, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { DotsThree, LockSimple, Plus } from 'phosphor-react-native';
import IconButton from '../../../../components/ui/IconButton';
import SelectionButton from '../../../../components/ui/SelectionButton';

export const TILE_GAP = 10;

function TileFrame({ selected, highlighted, colors, dashed, children, ...props }) {
  return (
    <SelectionButton {...props}
      style={({ pressed, focused }) => [styles.tile, {
        borderColor: selected || highlighted ? colors.accentColor : colors.borderColor,
        borderStyle: dashed ? 'dashed' : 'solid',
        opacity: pressed ? 0.7 : 1,
      }, Platform.OS === 'web' && focused && [styles.focusOutline, { outlineColor: colors.textColor }]]}>
      {children}
    </SelectionButton>
  );
}

// A miniature of the app in a theme's colors and corners: a toolbar, the current class and the next one.
export const ThemeTile = forwardRef(function ThemeTile({
  label, sample, selected, highlighted, locked, onPress, colors, style, menuLabel, onMenu,
}, menuRef) {
  const corner = Math.min((sample.radius ?? 14) / 2.5, 9);
  return (
    <View style={style}>
      <TileFrame accessibilityRole="radio" accessibilityLabel={label} colors={colors} selected={selected} highlighted={highlighted}
        accessibilityState={{ checked: selected, selected }} aria-checked={selected} aria-selected={selected} onPress={onPress}>
        <View pointerEvents="none" importantForAccessibility="no-hide-descendants" accessibilityElementsHidden
          style={[styles.sample, { backgroundColor: sample.backgroundColor, borderColor: sample.borderColor }]}>
          <View style={styles.sampleToolbar}>
            <View style={[styles.sampleAvatar, { backgroundColor: sample.accentColor }]} />
            <View style={[styles.sampleHeading, { backgroundColor: sample.textColor }]} />
            <View style={[styles.sampleAction, { backgroundColor: sample.buttonColor ?? sample.textColor3 }]} />
          </View>
          <View style={[styles.sampleLesson, { backgroundColor: sample.accentColor, borderRadius: corner }]}>
            <View style={[styles.sampleLessonTitle, { backgroundColor: sample.textOnAccent }]} />
            <View style={[styles.sampleLessonDetail, { backgroundColor: sample.textOnAccent }]} />
          </View>
          <View style={[styles.sampleNextLesson, { backgroundColor: sample.backgroundColor2, borderColor: sample.borderColor, borderRadius: corner }]}>
            <View style={[styles.sampleNextTitle, { backgroundColor: sample.textColor2 }]} />
          </View>
        </View>
        <View style={[styles.labelRow, onMenu && styles.labelRowWithMenu]}>
          <Text numberOfLines={1} style={[styles.label, { color: colors.textColor }]}>{label}</Text>
          {locked ? <LockSimple size={14} weight="bold" color={colors.textColor2} />
            : !onMenu && <View style={[styles.radio, { borderColor: selected ? colors.accentColor : colors.textColor3 }]}>
              {selected && <View style={[styles.radioDot, { backgroundColor: colors.accentColor }]} />}
            </View>}
        </View>
      </TileFrame>
      {onMenu && <IconButton ref={menuRef} icon={DotsThree} iconWeight="bold" size={32} iconSize={18} themeColors={colors}
        accessibilityLabel={menuLabel} onPress={onMenu} style={styles.menu} />}
    </View>
  );
});

export function AddTile({ label, colors, style, onPress, active }) {
  return (
    <View style={style}>
      <TileFrame accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ expanded: active }}
        aria-expanded={active} colors={colors} highlighted={active} dashed onPress={onPress}>
        <View style={styles.addBody}>
          <View style={styles.add}>
            <View style={[styles.addIcon, { backgroundColor: colors.accentSoft }]}>
              <Plus size={20} weight="bold" color={colors.accentTextColor} />
            </View>
          </View>
          <View style={styles.labelRow}>
            <Text numberOfLines={2} style={[styles.label, { color: colors.textColor }]}>{label}</Text>
          </View>
        </View>
      </TileFrame>
    </View>
  );
}

const styles = StyleSheet.create({
  tile: { minWidth: 0, borderWidth: 2, borderRadius: 16, padding: 6 },
  focusOutline: { outlineStyle: 'solid', outlineWidth: 2, outlineOffset: 2 },
  sample: { height: 92, borderRadius: 10, borderWidth: StyleSheet.hairlineWidth, padding: 8, gap: 7 },
  sampleToolbar: { height: 10, flexDirection: 'row', alignItems: 'center', gap: 5 },
  sampleAvatar: { width: 8, height: 8, borderRadius: 3 },
  sampleHeading: { width: '42%', height: 3, borderRadius: 2, opacity: 0.8 },
  sampleAction: { width: 12, height: 6, borderRadius: 3, marginLeft: 'auto' },
  sampleLesson: { height: 30, padding: 6, justifyContent: 'center', gap: 5 },
  sampleLessonTitle: { width: '80%', height: 4, borderRadius: 2, opacity: 0.9 },
  sampleLessonDetail: { width: '48%', height: 3, borderRadius: 2, opacity: 0.55 },
  sampleNextLesson: { height: 18, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 6, justifyContent: 'center' },
  sampleNextTitle: { width: '64%', height: 3, borderRadius: 2, opacity: 0.7 },
  labelRow: { minHeight: 33, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 4, paddingHorizontal: 2, paddingTop: 10, paddingBottom: 4 },
  labelRowWithMenu: { paddingRight: 26 },
  label: { flexShrink: 1, fontSize: 13, lineHeight: 19, fontWeight: '500' },
  radio: { width: 16, height: 16, borderWidth: 1.5, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  radioDot: { width: 8, height: 8, borderRadius: 4 },
  menu: { position: 'absolute', right: 6, bottom: 6 },
  // As tall as a theme's sample with its label. A second line of text takes its height from the icon area.
  addBody: { minHeight: 125 },
  add: { flexGrow: 1, alignItems: 'center', justifyContent: 'center' },
  addIcon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
});

// Phones show three tiles a row, like the modes; a wide settings column fits five.
export function useTileGrid() {
  const [width, setWidth] = useState(0);
  const columns = width >= 560 ? 5 : 3;
  return {
    onLayout: event => setWidth(event.nativeEvent.layout.width),
    tileStyle: width ? { width: Math.floor((width - (columns - 1) * TILE_GAP) / columns) } : gridStyles.fallbackTile,
  };
}

const gridStyles = StyleSheet.create({
  fallbackTile: { flexBasis: '30%', flexGrow: 1 },
});
