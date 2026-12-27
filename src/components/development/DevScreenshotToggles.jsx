import React, { useRef, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { ArrowCounterClockwise, CalendarBlank, Check, Clock, GraduationCap, Hourglass, Megaphone } from 'phosphor-react-native';
import { useScheduleData } from '../../context/ScheduleProvider';
import { useTimeFormat } from '../../context/TimeFormatContext';
import {
  CONTENT_DATE, resetScreenshotOptions, selectContentLanguage, setScreenshotOptions, useScreenshotFlags,
} from '../../config/development/screenshotMode';
import { contentCopy } from '../../config/development/universityContentSchedule';
import { getLocale, SUPPORTED_LANGUAGES } from '../../utils/i18n';
import { createDateAtTime } from '../../utils/scheduleTime';
import { TimeRow } from '../../pages/Settings/components/Premium/PlannerAvailability';
import CalendarSheet from '../CalendarSheet/CalendarSheet';
import AppButton from '../ui/AppButton';
import AppSwitch from '../ui/AppSwitch';
import SettingsGroup from '../ui/SettingsKit/SettingsGroup';
import SettingsRow from '../ui/SettingsKit/SettingsRow';
import { dateToTimeString } from '../ui/TimeFieldPicker';

const times = { during: '09:22', break: '11:30', after: '15:00' };

export default function DevScreenshotToggles({ themeColors, quickStart = false }) {
  const { lang } = useScheduleData();
  const clock = useTimeFormat();
  const { language, frozenAt, adsHidden, activeLesson } = useScreenshotFlags();
  const [calendarOpen, setCalendarOpen] = useState(false);
  const calendarAnchor = useRef(null);
  const text = contentCopy[lang];
  const frozen = frozenAt != null;
  const date = new Date(frozenAt ?? CONTENT_DATE);
  const time = dateToTimeString(date);
  const setTime = value => setScreenshotOptions({ frozenAt: createDateAtTime(date, value).getTime() });
  const toggleRow = (icon, label, checked, onPress, desc) => (
    <SettingsRow {...{ icon, label, desc, onPress, themeColors }} showCaret={false} skipHaptic
      accessibilityRole="switch" accessibilityState={{ checked }} rightContentPointerEvents="none"
      rightContent={<AppSwitch value={checked} onValueChange={onPress} themeColors={themeColors} interactive={false} />} />
  );

  const controls = (
    <SettingsGroup title={text.title} themeColors={themeColors}>
      <Text style={[styles.hint, { color: themeColors.textColor2 }]}>{text.hint}</Text>
      {SUPPORTED_LANGUAGES.map(({ code, label }) => (
        <SettingsRow key={code} icon={GraduationCap} label={label} value={contentCopy[code].university}
          valuePosition="below" themeColors={themeColors} showCaret={false}
          accessibilityRole="radio" accessibilityState={{ checked: language === code }}
          rightContent={language === code && <Check size={20} color={themeColors.accentTextColor} weight="bold" />}
          onPress={() => selectContentLanguage(code)} />
      ))}
      {!quickStart && toggleRow(Clock, text.freeze, frozen, () => setScreenshotOptions({ frozenAt: frozen ? null : CONTENT_DATE }),
        frozen ? undefined : clock.dateTime(CONTENT_DATE, getLocale(lang)))}
      {!quickStart && frozen && (
        <SettingsRow ref={calendarAnchor} themeColors={themeColors} icon={CalendarBlank} label={text.date} valuePosition="below"
          value={date.toLocaleDateString(getLocale(lang), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
          onPress={() => setCalendarOpen(true)} />
      )}
      {!quickStart && frozen && <TimeRow label={text.time} value={time} onChange={setTime} {...{ lang, themeColors }} />}
      {!quickStart && frozen && language && (
        <View style={styles.times}>
          {Object.entries(times).map(([key, value]) => (
            <AppButton key={key} themeColors={themeColors} variant={value === time ? 'primary' : 'tinted'}
              label={text[key] + ' · ' + clock.time(value)} onPress={() => setTime(value)} />
          ))}
        </View>
      )}
      {!quickStart && !frozen && toggleRow(Hourglass, text.firstClass, activeLesson,
        () => setScreenshotOptions({ activeLesson: !activeLesson }), text.countdown)}
      {!quickStart && Platform.OS !== 'web' && toggleRow(Megaphone, text.ads, !adsHidden,
        () => setScreenshotOptions({ adsHidden: !adsHidden }))}
      {!quickStart && (language || frozen || adsHidden || activeLesson) && (
        <SettingsRow icon={ArrowCounterClockwise} label={text.reset} desc={language ? text.mySchedules : undefined}
          themeColors={themeColors} showCaret={false} onPress={resetScreenshotOptions} />
      )}
    </SettingsGroup>
  );

  if (quickStart || !frozen) return controls;
  return (
    <>
      {controls}
      <CalendarSheet visible={calendarOpen} currentDate={date} anchorRef={calendarAnchor}
        onDateSelect={day => setScreenshotOptions({ frozenAt: createDateAtTime(day, time).getTime() })}
        onClose={() => setCalendarOpen(false)} />
    </>
  );
}

const styles = StyleSheet.create({
  hint: { fontSize: 14, lineHeight: 20, paddingHorizontal: 16, paddingVertical: 12 },
  times: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 16, paddingVertical: 12 },
});
