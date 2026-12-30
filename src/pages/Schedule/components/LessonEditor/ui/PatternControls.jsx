import React, { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { ArrowsLeftRight, Minus, Plus } from 'phosphor-react-native';
import AppButton from '../../../../../components/ui/AppButton';
import AppSlider from '../../../../../components/ui/AppSlider';
import GradientBackground from '../../../../../components/ui/GradientBackground';
import IconButton from '../../../../../components/ui/IconButton';
import SelectionButton from '../../../../../components/ui/SelectionButton';
import TabSwitcher from '../../../../../components/ui/TabSwitcher';
import { CENTERED_PATTERN, PATTERN_LIMITS } from '../../../../../config/classPatterns';
import { RADIUS, SPACE, TYPE } from '../../../../../config/uiTokens';
import { t } from '../../../../../utils/i18n';

function Slider({ field, value, onChange, themeColors, copy }) {
  const [min, max] = PATTERN_LIMITS[field === 'angle' ? 'rotation' : field];
  const step = field === 'zoom' ? 5 : 1;
  const label = copy(field);
  const unit = field === 'rotation' || field === 'angle' ? '°' : '%';
  return <View>
    <View style={styles.row}>
      <Text style={[TYPE.label, styles.grow, { color: themeColors.textColor }]}>{label}</Text>
      <Text style={[TYPE.label, styles.value, { color: themeColors.textColor2 }]}>{value}{unit}</Text>
    </View>
    <View style={styles.row}>
      <IconButton themeColors={themeColors} icon={Minus} disabled={value <= min}
        accessibilityLabel={copy('decrease', { label })} onPress={() => onChange(Math.max(min, value - step))} />
      <View style={styles.grow}>
        <AppSlider min={min} max={max} step={step} value={value} themeColors={themeColors}
          accessibilityLabel={label} testID={'pattern-' + field} resolveValue={Math.round} onValueChange={onChange} />
      </View>
      <IconButton themeColors={themeColors} icon={Plus} disabled={value >= max}
        accessibilityLabel={copy('increase', { label })} onPress={() => onChange(Math.min(max, value + step))} />
    </View>
  </View>;
}

export function PositionControls({ pattern, update, themeColors, copy, hint }) {
  return <>
    <Text style={[TYPE.caption, { color: themeColors.textColor2 }]}>{hint}</Text>
    {Object.keys(PATTERN_LIMITS).map(field => (
      <Slider key={field} {...{ field, themeColors, copy }} value={pattern[field]}
        onChange={value => update({ [field]: value })} />
    ))}
    <AppButton themeColors={themeColors} variant="secondary" label={copy('center')} fullWidth
      onPress={() => update(CENTERED_PATTERN)} />
  </>;
}

export function FillControls({ pattern, update, themeColors, copy, lang, onOpenColorPicker }) {
  const [layer, setLayer] = useState('ink');
  const previousGradients = useRef({});
  const selected = pattern[layer];
  const gradient = selected.colors.length > 1;
  const changeFill = fill => update({ [layer]: fill });
  const open = index => {
    onOpenColorPicker(selected.colors[index], color => {
      const colors = selected.colors.map((stop, i) => i === index ? color.toLowerCase() : stop);
      changeFill({ ...selected, colors });
    });
  };
  const changeMode = mode => {
    const first = selected.colors[0];
    if (mode === 'color') {
      previousGradients.current[layer] = selected;
      changeFill({ colors: [first], angle: 0 });
      return;
    }
    const previous = previousGradients.current[layer];
    const remaining = previous?.colors.slice(1) ?? [first === '#ffffff' ? '#69d6ff' : '#ffffff'];
    changeFill({ colors: [first, ...remaining], angle: previous?.angle ?? 0 });
  };
  const swap = () => {
    const { base, ink } = previousGradients.current;
    previousGradients.current = { base: ink, ink: base };
    update({ base: pattern.ink, ink: pattern.base });
  };

  return <>
    <View style={styles.row}>
      {['base', 'ink'].map((name, i) => {
        const fill = pattern[name];
        const checked = layer === name;
        return <React.Fragment key={name}>
          {i === 1 && <IconButton icon={ArrowsLeftRight} themeColors={themeColors}
            accessibilityLabel={copy('swap')} onPress={swap} />}
          <SelectionButton accessibilityRole="radio" accessibilityLabel={copy(name)}
            accessibilityState={{ checked }} aria-checked={checked} onPress={() => setLayer(name)}
            style={[styles.layer, { borderColor: checked ? themeColors.accentColor : themeColors.borderColor,
              backgroundColor: checked ? themeColors.accentSoft : themeColors.backgroundColor2 }]}>
            <GradientBackground gradient={fill.colors.length > 1 ? fill : null} fallbackColor={fill.colors[0]}
              style={[styles.swatch, { borderColor: themeColors.borderColor }]} />
            <Text style={[TYPE.label, { color: checked ? themeColors.accentTextColor : themeColors.textColor }]}>{copy(name)}</Text>
          </SelectionButton>
        </React.Fragment>;
      })}
    </View>
    <TabSwitcher themeColors={themeColors} size="toolbar" activeTab={gradient ? 'gradient' : 'color'}
      containerBackgroundColor={themeColors.backgroundColor2} onTabPress={changeMode}
      tabs={['color', 'gradient'].map(id => ({ id, label: t('schedule.lesson_editor.' + id + '_tab', lang) }))} />
    <View style={[styles.row, styles.stops]}>
      {selected.colors.map((color, index) => (
        <SelectionButton key={index} accessibilityRole="button" onPress={() => open(index)}
          accessibilityLabel={copy('choose_color', { layer: copy(layer), number: index + 1 })}
          style={[styles.stop, { borderColor: themeColors.borderColor, backgroundColor: themeColors.backgroundColor2 }]}>
          <View style={[styles.swatch, { backgroundColor: color, borderColor: themeColors.borderColor }]} />
          <Text style={[TYPE.label, { color: themeColors.textColor }]}>{color.toUpperCase()}</Text>
        </SelectionButton>
      ))}
    </View>
    {gradient && <Slider field="angle" value={selected.angle} {...{ themeColors, copy }}
      onChange={angle => changeFill({ ...selected, angle })} />}
  </>;
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  grow: { flex: 1 },
  value: { fontVariant: ['tabular-nums'] },
  layer: {
    flex: 1, minHeight: 60, gap: SPACE.xs, padding: SPACE.sm, borderRadius: RADIUS.button,
    alignItems: 'center', justifyContent: 'center', borderWidth: 2,
  },
  swatch: { width: 32, height: 24, borderRadius: RADIUS.small, borderWidth: StyleSheet.hairlineWidth },
  stops: { flexWrap: 'wrap' },
  stop: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', flexGrow: 1, flexBasis: 136,
    minHeight: 52, borderWidth: 1, borderRadius: RADIUS.button, gap: SPACE.sm,
  },
});
