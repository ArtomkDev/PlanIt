import React, { useEffect, useId, useRef, useState } from 'react';
import { Clock, PencilSimple } from 'phosphor-react-native';
import { CONTROL_HEIGHT, RADIUS, SHADOW } from '../../config/uiTokens';
import { useTimeFormat } from '../../context/TimeFormatContext';
import { t } from '../../utils/i18n';
import { formatMinutesToTime, parseTimeToMinutes } from '../../utils/scheduleTime';

const HOURS = Array.from({ length: 24 }, (_, hour) => hour);
const HALF_DAY = HOURS.slice(1, 13);
const MINUTES = Array.from({ length: 12 }, (_, step) => step * 5);
const twoDigits = (number) => String(number).padStart(2, '0');
const digitsOnly = (text) => text.replace(/[^0-9]/g, '');

const timeChoiceStyles = (themeColors) => ({
  '--time-control': themeColors.backgroundColor,
  '--time-border': themeColors.borderColor,
  '--time-text': themeColors.textColor,
  '--time-muted': themeColors.textColor2,
  '--time-accent': themeColors.accentColor,
  '--time-on-accent': themeColors.textOnAccent,
  '--time-hover': themeColors.hoverColor,
  '--time-radius': `${RADIUS.control}px`,
  '--time-control-height': `${CONTROL_HEIGHT.md}px`,
});

function formatTimeInput(raw, caret, previous, inputType) {
  const previousSeparator = previous.indexOf(':');
  const deleting = inputType?.startsWith('delete');
  const pasting = inputType === 'insertFromPaste';

  // Deleting the separator skips over it and removes the adjacent digit.
  if (previousSeparator !== -1 && raw === previous.replace(':', '')) {
    if (inputType === 'deleteContentBackward') {
      raw = `${raw.slice(0, Math.max(0, caret - 1))}:${raw.slice(caret)}`;
      caret = Math.max(0, caret - 1);
    } else if (inputType === 'deleteContentForward') {
      raw = `${raw.slice(0, caret)}:${raw.slice(caret + 1)}`;
      caret += 1;
    }
  }

  const digits = digitsOnly(raw);
  // Keep the existing hours and minutes separate when a digit is edited in the middle.
  let separator = -1;
  if (previousSeparator !== -1 || pasting) {
    separator = raw.indexOf(':', caret);
    if (separator === -1) separator = raw.indexOf(':');
  }
  if (pasting && separator === -1 && digits.length === 3) {
    const value = `0${digits[0]}:${digits.slice(1)}`;
    return parseTimeToMinutes(value) === null ? null : { value, caret: value.length };
  }

  const hours = separator === -1 ? digits.slice(0, 2) : digitsOnly(raw.slice(0, separator));
  const minutes = separator === -1 ? digits.slice(2) : digitsOnly(raw.slice(separator + 1));
  const previousMinutes = previousSeparator === -1 ? '' : previous.slice(previousSeparator + 1);
  if (hours.length > 2 || Number(hours) > 23 || minutes.length > 2 || Number(minutes) > 59) return null;
  if (hours.length === 1 && Number(hours) > 2 && separator === -1 && !deleting) return null;
  if (minutes.length === 1 && Number(minutes) > 5 && minutes !== previousMinutes && !deleting) return null;

  const showSeparator = hours.length === 2 || minutes.length > 0;
  const value = showSeparator ? `${hours}:${minutes}` : hours;
  const digitsBeforeCaret = digitsOnly(raw.slice(0, caret)).length;
  const caretAfterSeparator = showSeparator && (
    digitsBeforeCaret > hours.length
    || (digitsBeforeCaret === hours.length && (separator === -1 || caret > separator))
  );
  return { value, caret: digitsBeforeCaret + Number(caretAfterSeparator) };
}

function TimeChoices({ id, label, part, values, selected, onSelect, onClick }) {
  return (
    <fieldset id={id} data-part={part} className="planit-time-group">
      <legend>{label}</legend>
      <div className="planit-time-options">
        {values.map((value) => (
          <label key={value} className="planit-time-option">
            <input type="radio" name={id} checked={value === selected} onChange={() => onSelect(value)} onClick={onClick} />
            <span>{twoDigits(value)}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function TimePeriod({ label, pm, onChange, themeColors }) {
  return (
    <select className="planit-time-period" aria-label={label} style={timeChoiceStyles(themeColors)}
      value={pm ? 'PM' : 'AM'} onChange={event => onChange(event.target.value === 'PM')}>
      <option>AM</option>
      <option>PM</option>
    </select>
  );
}

export function WebTimeChoices({
  id, lang, selectedHour, selectedMinute, onSelectHour, onSelectMinute, themeColors, part, onHourClick,
}) {
  const clock = useTimeFormat();
  return (
    <div className="planit-time-groups" data-part={part} style={themeColors && timeChoiceStyles(themeColors)}>
      <TimeChoices id={`${id}-hours`} label={t('time_picker.hours', lang)} part="hours" values={clock.is24Hour ? HOURS : HALF_DAY}
        selected={selectedHour} onSelect={onSelectHour} onClick={onHourClick} />
      <TimeChoices id={`${id}-minutes`} label={t('time_picker.minutes', lang)} part="minutes" values={MINUTES}
        selected={selectedMinute} onSelect={onSelectMinute} />
    </div>
  );
}

function TimeDialog({ id, label, value, themeColors, lang, onChange, onDismiss }) {
  const clock = useTimeFormat();
  const dialogRef = useRef(null);
  const headingRef = useRef(null);
  const inputRef = useRef(null);
  const optionsRef = useRef(null);
  const minutesButtonRef = useRef(null);
  const pressedBackdrop = useRef(false);
  const [draft, setDraft] = useState(clock.input(value) || '');
  const [pm, setPm] = useState(value >= '12:00');
  const [error, setError] = useState('');
  const [part, setPart] = useState('hours');
  const parsed = parseTimeToMinutes(draft[1] === ':' ? `0${draft}` : draft);
  const [draftHour, draftMinute] = draft.split(':');
  const enteredHour = draftMinute !== undefined && draftHour
    ? parseTimeToMinutes(`${twoDigits(draftHour)}:00`)
    : null;
  const selectedHour = enteredHour === null ? null : enteredHour / 60;
  const selectedMinute = parseTimeToMinutes(`00:${draftMinute ?? ''}`);
  const previous = parseTimeToMinutes(clock.input(value)) ?? (clock.is24Hour ? 0 : 720);
  const hour = selectedHour ?? Math.floor(previous / 60);
  const minute = selectedMinute ?? previous % 60;
  const hoursLabel = t('time_picker.hours', lang);
  const minutesLabel = t('time_picker.minutes', lang);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog.open) return;
    const canType = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
    (canType ? inputRef.current : headingRef.current).autofocus = true;
    dialog.showModal();
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    const viewport = window.visualViewport;
    if (!viewport) return undefined;
    const fitViewport = () => {
      // The mobile keyboard changes the visible viewport without always resizing the page.
      const bottom = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
      dialog.style.setProperty('--time-visible-height', `${viewport.height}px`);
      dialog.style.setProperty('--time-visible-bottom', `${bottom}px`);
    };
    fitViewport();
    viewport.addEventListener('resize', fitViewport);
    viewport.addEventListener('scroll', fitViewport);
    return () => {
      viewport.removeEventListener('resize', fitViewport);
      viewport.removeEventListener('scroll', fitViewport);
    };
  }, []);

  const showPart = (next) => {
    if (next === part) return;
    setPart(next);
    optionsRef.current.scrollTop = 0;
  };
  const advanceToMinutes = (event) => {
    const button = minutesButtonRef.current;
    if (!event.detail || !button.getClientRects().length) return;
    showPart('minutes');
    button.focus({ preventScroll: true });
  };
  const update = (next) => {
    setDraft(next);
    setError('');
  };
  const handleInput = (event) => {
    const input = event.currentTarget;
    const raw = input.value;
    const caret = input.selectionStart ?? raw.length;
    const { data, inputType } = event.nativeEvent;
    if (!clock.is24Hour && inputType === 'insertFromPaste') {
      const pasted = /^(0?[1-9]|1[0-2]):([0-5]\d)\s*(am|pm)$/i.exec(raw.trim());
      if (pasted) {
        setPm(pasted[3].toUpperCase() === 'PM');
        update(`${twoDigits(pasted[1])}:${pasted[2]}`);
        return;
      }
    }
    const edit = data && !digitsOnly(data) ? null : formatTimeInput(raw, caret, draft, inputType);
    const next = edit?.value ?? draft;
    if (next !== raw) {
      const insertedLength = data?.length ?? Math.max(0, raw.length - draft.length);
      const selectionStart = edit?.caret ?? Math.max(0, caret - insertedLength);
      const selectionEnd = edit?.caret ?? Math.max(selectionStart, draft.length - (raw.length - caret));
      input.value = next;
      input.setSelectionRange(selectionStart, selectionEnd);
    }
    if (next !== draft) update(next);
  };
  const submit = (event) => {
    event.preventDefault();
    const time = parsed === null ? null : clock.fromInput(formatMinutesToTime(parsed), pm);
    const message = time ? onChange(time) : t('time_picker.invalid_time', lang);
    if (message) {
      setError(message);
      inputRef.current.focus();
      return;
    }
    dialogRef.current.close();
  };

  return (
    <dialog
      ref={dialogRef}
      id={id}
      className="planit-time-dialog"
      aria-labelledby={`${id}-title`}
      onClose={onDismiss}
      onPointerDown={(event) => { pressedBackdrop.current = event.target === event.currentTarget; }}
      onClick={(event) => {
        if (pressedBackdrop.current && event.target === event.currentTarget) event.currentTarget.close();
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Escape') event.preventDefault();
      }}
      onKeyUp={(event) => {
        if (event.key !== 'Escape') return;
        // An enclosing React Native Web modal handles Escape on keyup.
        event.stopPropagation();
        event.currentTarget.close();
      }}
      style={{
        ...timeChoiceStyles(themeColors),
        '--time-surface': themeColors.backgroundColor2,
        '--time-accent-text': themeColors.accentTextColor,
        '--time-selected': themeColors.accentSoft,
        '--time-danger': themeColors.dangerColor,
        '--time-scrim': themeColors.scrimColor,
        '--time-surface-radius': `${RADIUS.surface}px`,
        '--time-shadow': SHADOW.dialog.web,
      }}
    >
      <form onSubmit={submit}>
        <div className="planit-time-header">
          <div className="planit-time-heading">
            <Clock size={22} color={themeColors.accentTextColor} weight="duotone" aria-hidden="true" />
            <h2 ref={headingRef} tabIndex={-1} id={`${id}-title`}>{label}</h2>
          </div>
          <div className="planit-time-entry">
            <label htmlFor={`${id}-input`}>{t('time_picker.exact_time', lang)}</label>
            <span className="planit-time-entry-control">
              <input
                id={`${id}-input`} ref={inputRef}
                className="planit-time-input"
                name="time"
                aria-invalid={!!error}
                aria-describedby={error ? `${id}-error` : undefined}
                inputMode="numeric"
                enterKeyHint="done"
                autoComplete="off"
                spellCheck={false}
                placeholder={clock.is24Hour ? '00:00' : '12:00'}
                value={draft}
                onFocus={(event) => event.currentTarget.select()}
                onChange={handleInput}
              />
              {clock.is24Hour ? <PencilSimple size={16} color={themeColors.textColor2} aria-hidden="true" />
                : <TimePeriod label={t('time_picker.period', lang)} pm={pm} themeColors={themeColors}
                    onChange={next => { setPm(next); setError(''); }} />}
            </span>
          </div>
        </div>
        <div className="planit-time-part-buttons">
          <button type="button" aria-controls={`${id}-hours`} aria-pressed={part === 'hours'} onClick={() => showPart('hours')}>
            {hoursLabel}<strong>{selectedHour === null ? '—' : twoDigits(selectedHour)}</strong>
          </button>
          <button ref={minutesButtonRef} type="button" aria-controls={`${id}-minutes`} aria-pressed={part === 'minutes'} onClick={() => showPart('minutes')}>
            {minutesLabel}<strong>{selectedMinute === null ? '—' : twoDigits(selectedMinute)}</strong>
          </button>
        </div>
        <div className="planit-time-body" ref={optionsRef}>
          <WebTimeChoices id={id} lang={lang} part={part} selectedHour={selectedHour} selectedMinute={selectedMinute}
            onSelectHour={(next) => update(formatMinutesToTime(next * 60 + minute))} onHourClick={advanceToMinutes}
            onSelectMinute={(next) => update(formatMinutesToTime(hour * 60 + next))} />
        </div>
        <div className="planit-time-footer">
          {error && <p id={`${id}-error`} role="alert">{error}</p>}
          <div className="planit-time-actions">
            <button type="button" onClick={() => dialogRef.current.close()}>{t('common.cancel', lang)}</button>
            <button type="submit">{t('common.done', lang)}</button>
          </div>
        </div>
      </form>
    </dialog>
  );
}

// onChange may return a localized validation message to keep the draft open.
export default function WebTimePicker({ label, value, themeColors, lang, onChange, invalid, renderTrigger }) {
  const id = useId();
  const clock = useTimeFormat();
  const [open, setOpen] = useState(false);
  const openPicker = () => setOpen(true);

  return (
    <>
      {renderTrigger ? renderTrigger(openPicker, open) : (
        <button
          type="button"
          className="planit-time-trigger"
          aria-label={value ? `${label}, ${clock.time(value)}` : label}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls={open ? id : undefined}
          aria-invalid={invalid || undefined}
          onClick={openPicker}
          style={{
            '--time-control-height': `${CONTROL_HEIGHT.md}px`,
            '--time-radius': `${RADIUS.control}px`,
            '--time-control': themeColors.backgroundColor,
            '--time-text': themeColors.textColor,
            '--time-muted': themeColors.textColor2,
            '--time-border': invalid ? themeColors.dangerColor : themeColors.borderColor,
            '--time-hover': themeColors.hoverColor,
          }}
        >
          <span>{clock.time(value) || '—'}</span>
          <Clock size={16} color={themeColors.textColor2} aria-hidden="true" />
        </button>
      )}
      {open && (
        <TimeDialog id={id} label={label} value={value} themeColors={themeColors} lang={lang}
          onChange={onChange} onDismiss={() => setOpen(false)} />
      )}
    </>
  );
}
