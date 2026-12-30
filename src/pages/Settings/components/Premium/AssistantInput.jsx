import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Keyboard, Platform, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import Animated, {
  cancelAnimation, interpolateColor, useAnimatedStyle, useSharedValue, withDelay, withSequence, withTiming,
} from 'react-native-reanimated';
import { ArrowUp, Camera, FileText, Images, Microphone, Paperclip, Stop, X } from 'phosphor-react-native';
import AppButton from '../../../../components/ui/AppButton';
import AppTextInput from '../../../../components/ui/AppTextInput';
import IconButton from '../../../../components/ui/IconButton';
import { RADIUS, SPACE, TYPE } from '../../../../config/uiTokens';
import useReducedMotionPreference from '../../../../hooks/useReducedMotionPreference';
import { MAX_COMMAND_LENGTH } from '../../../../services/taskAssistantService';
import { aiFailureCode } from '../../../../services/aiDiagnostics';
import { deviceVoiceLocale, dictate, hasDictation } from '../../../../services/assistantDictation';
import { releaseAssistantFiles } from '../../../../services/taskAssistantQueue';
import { MAX_ASSISTANT_FILES, MAX_FILE_EXCERPT } from '../../../../utils/assistantFiles';
import { recordLog } from '../../../../utils/appLog';
import { t } from '../../../../utils/i18n';
import { FileChip } from './FileDrafts';

const tools = [['camera', Camera, 'attach_camera'], ['photos', Images, 'attach_media'], ['document', FileText, 'attach_files']];
const noFiles = [];
const VOICE_FADE_MS = 900;
const WORD_RISE_MS = 95;
const WORD_GAP_MS = 75;
const emptyPartial = { text: '', count: 0, highlights: [], beats: [] };

const clockTime = seconds => Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');

function FileDetails({ file, lang, themeColors, onChange, onRemove }) {
  const copy = (key, params) => t('task_assistant.' + key, lang, params);
  const { formatFileSize } = require('../../../../services/attachmentService');
  const caption = [TYPE.caption, { color: themeColors.textColor2 }];
  const meta = [copy('kind_' + file.kind), file.pages && copy('pages', { count: file.pages }),
    file.duration && clockTime(file.duration), formatFileSize(file.size, lang), file.timetable && copy('file_timetable')];
  return <View style={styles.file}>
    <Text style={[TYPE.label, { color: themeColors.textColor }]}>{file.name}</Text>
    <Text style={caption}>{meta.filter(Boolean).join(' · ')}</Text>
    {file.excerpt == null ? <>
      {file.kind === 'image' && <Text style={caption}>{copy('photo_no_text')}</Text>}
      <Text style={caption}>{copy(file.kind === 'image' ? 'photo_details_only' : 'file_no_text')}</Text>
    </> : <>
      <Text style={caption}>{copy('file_text')}</Text>
      <AppTextInput value={file.excerpt} multiline maxLength={MAX_FILE_EXCERPT} style={styles.preview} accessibilityLabel={copy('file_text')}
        onChangeText={excerpt => onChange({ excerpt })} />
    </>}
    <AppButton themeColors={themeColors} variant="ghost" style={styles.chipAction} label={copy('remove_file', { name: file.name })}
      onPress={onRemove} />
  </View>;
}

export default function AssistantInput({
  maxHeight, background, notice, lang, themeColors, disabled, text, onChange, inputRef, onReading, transcript, onTranscript,
  voiceLocale, voiceGroups, voiceRequest, onVoiceHandled, canHoldTab, confirmVoice, onVoice, sendLabel, canSend, onSend, canSendVoice, onSendVoice,
  files = noFiles, onFiles, canAttach, active = true, textOnly = false, autoFocus = false,
}) {
  const [expanded, setExpanded] = useState(false);
  const [editing, setEditing] = useState(autoFocus);
  const field = useRef(null);
  useImperativeHandle(inputRef, () => ({
    focus() {
      if (field.current) field.current.focus();
      else setEditing(true);
    },
    showAttachments() {
      Keyboard.dismiss();
      setExpanded(true);
    },
  }), []);
  const [failure, setFailure] = useState(null);
  const [pending, setPending] = useState([]);
  const [selected, setSelected] = useState(null);
  const dictation = transcript != null;
  const [partial, setPartial] = useState(emptyPartial);
  const [suggestion, setSuggestion] = useState(null);
  const [stop, setStop] = useState(null);
  const [voiceState, setVoiceState] = useState(null);
  const [source, setSource] = useState(null);
  const reduceMotion = useReducedMotionPreference();
  const sendWhenDone = useRef(false);
  const recording = source === 'voice';
  const value = recording ? partial.text : dictation ? transcript : text;
  const [job, setJob] = useState(null);
  const reading = useRef(null);
  const copy = (key, params) => t('task_assistant.' + key, lang, params);
  const keyboard = !hasDictation();
  const handled = useRef(null);
  useEffect(() => () => {
    clearTimeout(reading.current?.timer);
    reading.current?.controller.abort();
    reading.current = null;
    onReading(false);
  }, [onReading]);

  const cancel = () => {
    const active = reading.current;
    reading.current = null;
    clearTimeout(active?.timer);
    active?.controller.abort();
    setJob(null);
    setPartial(emptyPartial);
    setStop(null);
    setSuggestion(null);
    setSource(null);
    if (dictation && !active) onTranscript(null);
    setPending([]);
    onReading(false);
  };

  const removeFile = file => {
    setSelected(null);
    onFiles(current => current.filter(item => item.id !== file.id));
    releaseAssistantFiles([file]);
  };

  // Each file is read on the device and kept in the local file cache, so a queued message survives a restart.
  const attach = async kind => {
    if (reading.current) return;
    setFailure(null);
    setSource(kind);
    onReading('reading');
    const controller = new AbortController();
    const active = { controller, timer: setTimeout(() => {
      if (reading.current !== active) return;
      cancel();
      recordLog('error', 'AI assistant file pick failed', { code: 'timeout' });
      setFailure(copy('read_failed'));
    }, 120_000) };
    reading.current = active;
    const service = require('../../../../services/attachmentService');
    const problems = [];
    const reportFileError = error => {
      recordLog('error', 'AI assistant attachment failed', { code: aiFailureCode(error) });
      problems.push(service.formatAttachmentError(error, lang));
    };
    try {
      const pick = kind === 'camera' ? service.captureAttachmentPhoto
        : kind === 'photos' ? service.pickAttachmentPhotos : service.pickAttachmentFiles;
      const { attachments, errors } = await pick({ videos: true });
      clearTimeout(active.timer);
      if (reading.current !== active) return;
      const ids = new Set(files.map(file => file.id));
      const unique = attachments.filter(file => !ids.has(file.id) && ids.add(file.id));
      const accepted = unique.slice(0, Math.max(0, MAX_ASSISTANT_FILES - files.length));
      errors.forEach(reportFileError);
      if (accepted.length < unique.length) {
        recordLog('warn', 'AI assistant attachment limit reached');
        problems.push(copy('too_many_files', { count: MAX_ASSISTANT_FILES }));
      }
      setPending(accepted);
      const { analyzeAssistantFile } = require('../../../../services/assistantFileReader');
      for (const draft of accepted) {
        try {
          const info = await analyzeAssistantFile(draft, { signal: controller.signal, setJob: next => {
            if (reading.current === active) setJob(next);
          } });
          const [stored] = await service.storeAttachmentDrafts([draft], { storageMode: 'local' });
          const [file] = service.normalizeAttachmentLibrary([stored]);
          if (reading.current !== active) {
            await service.deleteLocalAttachmentCaches([file]);
            return;
          }
          // A clarification can return earlier files to the composer while a picker is open.
          let acceptedFile = false;
          await onFiles(current => {
            if (current.some(item => item.id === file.id)) {
              acceptedFile = true;
              return current;
            }
            if (current.length >= MAX_ASSISTANT_FILES) return current;
            acceptedFile = true;
            return [...current, { id: file.id, name: file.name, size: Math.max(1, file.size), ...info, file }];
          });
          if (!acceptedFile) {
            await service.deleteLocalAttachmentCaches([file]);
            problems.push(copy('too_many_files', { count: MAX_ASSISTANT_FILES }));
            break;
          }
          if (reading.current !== active) return;
        } catch (error) {
          if (reading.current !== active) return;
          reportFileError(error);
        }
        setPending(items => items.filter(item => item !== draft));
      }
    } catch (error) {
      if (reading.current === active) reportFileError(error);
    } finally {
      clearTimeout(active.timer);
      if (reading.current === active) {
        reading.current = null;
        setSource(null);
        setPending([]);
        setJob(null);
        setExpanded(false);
        onReading(false);
        if (problems.length) setFailure(problems.slice(0, 2).join('\n'));
      }
    }
  };

  const dictateText = async () => {
    if (reading.current) return;
    setFailure(null);
    if (keyboard) {
      setFailure(copy('keyboard'));
      inputRef.current?.focus();
      return;
    }
    Keyboard.dismiss();
    setExpanded(false);
    if (confirmVoice && !(await confirmVoice())) return;
    let heard = emptyPartial;
    sendWhenDone.current = false;
    setVoiceState('mic_starting');
    setSource('voice');
    onReading('reading');
    const controller = new AbortController();
    const active = { controller, timer: setTimeout(() => {
      if (reading.current !== active) return;
      cancel();
      recordLog('error', 'AI assistant dictation failed', { code: 'timeout' });
      setFailure(copy('voice_unavailable'));
    }, 120_000) };
    reading.current = active;
    let result;
    try {
      const voice = await dictate({
        locale: voiceLocale || deviceVoiceLocale(lang), groups: voiceGroups, signal: controller.signal,
        onState: state => { if (reading.current === active) setVoiceState(state); },
        onPartial: value => {
          if (reading.current !== active || value === heard.text) return;
          heard = updatePartial(heard, value);
          setPartial(heard);
        },
        onStopReady: finish => { if (reading.current === active) setStop(() => finish); },
      });
      if (reading.current !== active || !voice.text) return;
      const quick = !dictation && !voice.suggestion && (sendWhenDone.current || !voice.partial);
      if (quick && onVoice?.(voice.text)) return;
      const prefix = transcript?.trim() ? transcript.trimEnd() + ' ' : '';
      result = prefix + voice.text;
      setSuggestion(voice.suggestion ? prefix + voice.suggestion : null);
      onTranscript(result);
    } catch (error) {
      const message = error.code === 'ERR_DICTATION_PERMISSION' ? 'voice_permission'
        : error.code === 'ERR_DICTATION_LANGUAGE' ? 'voice_language_unavailable' : 'voice_unavailable';
      if (reading.current === active) {
        recordLog('error', 'AI assistant dictation failed', { code: message });
        setFailure(copy(message));
      }
    } finally {
      clearTimeout(active.timer);
      if (reading.current === active) {
        reading.current = null;
        setSource(null);
        setPartial(emptyPartial);
        setStop(null);
        onReading(result ? 'preview' : false);
      }
    }
  };

  // The chat stays mounted behind other screens: leaving it releases the keyboard and the microphone.
  useEffect(() => {
    if (active) return;
    field.current?.blur();
    if (recording) cancel();
  }, [active, recording]);

  useEffect(() => {
    if (!voiceRequest || handled.current === voiceRequest) return;
    handled.current = voiceRequest;
    onVoiceHandled();
    if (!disabled) dictateText();
  }, [voiceRequest, disabled, dictation, onVoiceHandled]);

  const LocalReader = job && require('../../../../services/recognition/localSchedule').LocalReader;
  const caption = [TYPE.caption, { color: themeColors.textColor2 }];
  const sendDisabled = !!disabled || !!source || !(dictation ? canSendVoice : canSend);
  const send = () => {
    if (sendDisabled) return;
    setExpanded(false);
    setFailure(null);
    if (dictation) {
      if (onSendVoice()) onReading(false);
    } else onSend();
  };
  const finishVoice = sendNow => {
    sendWhenDone.current = sendNow;
    setVoiceState('transcribing');
    stop();
  };
  const sendButton = (enabled, onPress) => <IconButton themeColors={themeColors} icon={ArrowUp} iconWeight="bold"
    accessibilityLabel={sendLabel} tooltip={sendLabel} disabled={!enabled} onPress={onPress}
    style={[styles.round, { backgroundColor: enabled ? themeColors.accentColor : themeColors.accentSoft }]}
    iconColor={enabled ? themeColors.textOnAccent : themeColors.accentTextColor} />;
  const filled = [styles.round, { backgroundColor: themeColors.backgroundColor3 }];
  const voiceLabel = copy(onVoice && !keyboard ? 'dictate_send' : 'voice');
  const cancelLabel = t('common.cancel', lang);
  const showCount = !recording && value.length >= MAX_COMMAND_LENGTH - 100;
  const shown = files.find(file => file.id === selected);
  const details = !recording && !!(notice || showCount || (dictation && (suggestion || !onVoice))
    || expanded || files.length || pending.length || failure);
  const docked = maxHeight != null;
  const iosBar = docked && Platform.OS === 'ios';
  const micOnly = iosBar && !dictation && !text && !files.length;
  const reserved = SPACE.sm * 2 + (details ? 52 : 0);
  const fieldHeight = docked ? Math.max(44, Math.min(108, maxHeight - reserved)) : 108;
  const options = details && <View style={styles.options}>
    {!!(files.length || pending.length) && <View style={styles.chips}>
      {files.map(file => <FileChip key={file.id} name={file.name} mimeType={file.file.mimeType}
        preview={file.file.imagePreview?.uri} themeColors={themeColors}
        selected={selected === file.id} disabled={!!source} onPress={() => setSelected(selected === file.id ? null : file.id)}
        removeLabel={copy('remove_file', { name: file.name })} onRemove={() => removeFile(file)} />)}
      {pending.map(file => <FileChip key={file.id} name={file.name} mimeType={file.mimeType} themeColors={themeColors}
        label={copy('reading_file', { name: file.name })} />)}
    </View>}
    {files.some(file => file.truncated) && <Text accessibilityLiveRegion="polite"
      style={[TYPE.caption, { color: themeColors.textColor2 }]}>{copy('excerpt_limit', { limit: MAX_FILE_EXCERPT })}</Text>}
    {shown && <FileDetails file={shown} {...{ lang, themeColors }} onRemove={() => removeFile(shown)}
      onChange={patch => onFiles(current => current.map(item => item.id === shown.id ? { ...item, ...patch } : item))} />}
    {failure && <Text accessibilityRole="alert" style={[TYPE.caption, { color: themeColors.dangerColor }]}>{failure}</Text>}
    {notice}
    {showCount && <Text style={caption}>{value.length} / {MAX_COMMAND_LENGTH}</Text>}
    {dictation && !onVoice && <Text style={caption}>{copy(canHoldTab ? 'voice_send' : 'voice_send_mic')}</Text>}
    {dictation && !!suggestion && <AppButton themeColors={themeColors} variant="secondary" fullWidth
      label={t('task_assistant.voice_alternative', lang, { text: suggestion })}
      onPress={() => { onTranscript(suggestion); setSuggestion(null); }} />}
    {(expanded || (!!source && source !== 'voice')) && <>
      <View style={styles.buttons}>
        {tools.map(([key, icon, label]) => <AppButton key={key} icon={icon} themeColors={themeColors}
          style={styles.tool} label={copy(label)} variant="secondary" loading={source === key}
          disabled={disabled || !!source || files.length >= MAX_ASSISTANT_FILES} onPress={() => attach(key)} />)}
        {!!source && <AppButton themeColors={themeColors} variant="ghost" label={cancelLabel} onPress={cancel} />}
      </View>
      <Text style={caption}>{copy('files_hint')}</Text>
      <Text style={caption}>{copy('files_limit')}</Text>
    </>}
    {LocalReader && <LocalReader job={job} />}
  </View>;

  const row = (
    <View style={styles.row}>
      {dictation
        ? <IconButton themeColors={themeColors} icon={X} accessibilityLabel={cancelLabel} tooltip={cancelLabel} onPress={cancel}
          style={styles.round} />
        : canAttach && <IconButton icon={expanded ? X : Paperclip} themeColors={themeColors} tooltip={copy('input_methods')}
          accessibilityLabel={copy('input_methods')} accessibilityState={{ expanded }} style={styles.round}
          onPress={() => { Keyboard.dismiss(); setExpanded(!expanded); }} disabled={disabled || !!source} />}
      <AppTextInput ref={field} value={value} placeholder={copy('message')} accessibilityLabel={copy('prompt')}
        autoFocus={editing} onBlur={() => setEditing(false)}
        numberOfLines={Platform.OS === 'web' || (iosBar && !value) ? 1 : undefined}
        multiline style={[styles.command, { maxHeight: fieldHeight }]} maxLength={dictation ? 10000 : MAX_COMMAND_LENGTH} editable={!disabled && !source}
        onKeyPress={Platform.OS === 'web' ? event => {
          if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
          event.preventDefault();
          if (!event.repeat) send();
        } : undefined}
        onChangeText={dictation ? value => { setSuggestion(null); onTranscript(value); } : onChange} />
      {!textOnly && !dictation && <IconButton themeColors={themeColors} icon={Microphone} style={micOnly ? filled : styles.round}
        accessibilityLabel={voiceLabel} tooltip={voiceLabel} disabled={disabled || !!source} onPress={dictateText} />}
      {!textOnly && !micOnly && sendButton(!sendDisabled, send)}
    </View>
  );

  const voiceStatus = recording && copy(voiceState);
  const voice = recording && <View style={styles.voice}>
    <VoiceTranscript partial={partial} status={voiceStatus} themeColors={themeColors} reduceMotion={reduceMotion} />
    <View style={styles.row}>
      <IconButton themeColors={themeColors} icon={X} accessibilityLabel={cancelLabel} tooltip={cancelLabel} onPress={cancel}
        style={filled} />
      {partial.text && voiceState === 'transcribing'
        ? <Text numberOfLines={1} accessibilityLiveRegion="polite" style={[TYPE.caption, styles.voiceStatus,
          { color: themeColors.textColor2 }]}>{voiceStatus}</Text>
        : <VoiceWaveform beats={partial.beats} listening={voiceState === 'listening'} themeColors={themeColors} reduceMotion={reduceMotion} />}
      {stop && <IconButton themeColors={themeColors} icon={Stop} iconWeight="fill" style={filled}
        accessibilityLabel={copy('stop_dictation')} tooltip={copy('stop_dictation')}
        disabled={voiceState === 'transcribing'} onPress={() => finishVoice(false)} />}
      {stop && onVoice && !dictation && sendButton(voiceState !== 'transcribing', () => finishVoice(true))}
    </View>
  </View>;

  return <View style={[styles.panel, !docked && { backgroundColor: themeColors.backgroundColor2,
    borderWidth: StyleSheet.hairlineWidth, borderColor: themeColors.borderColor }]}>
    {background}
    {voice || row}
    {docked && details
      ? <ScrollView style={styles.details} keyboardShouldPersistTaps="handled" alwaysBounceVertical={false}
        nestedScrollEnabled>{options}</ScrollView>
      : options}
  </View>;
}

// A recognizer can revise the spelling, punctuation or case of a word many times.
// Keep the animation attached to its position and pulse only for new words.
function updatePartial(previous, text) {
  const words = Array.from(text.matchAll(/\S+/gu)).filter(([word]) => /[\p{L}\p{N}]/u.test(word));
  const count = words.length;
  if (!count) return { ...emptyPartial, text };
  const now = Date.now();
  const highlights = previous.highlights.filter(part => part.index < count && now - part.at < VOICE_FADE_MS + part.delay);
  // Keep a late batch close to live speech instead of replaying a whole sentence.
  const first = Math.max(previous.count, count - 3);
  const added = words.slice(first);
  added.forEach((_, i) => highlights.push({ index: first + i, at: now, delay: i * (WORD_RISE_MS + WORD_GAP_MS) }));
  const beats = added.length ? added.map(([word]) => Math.min(1, 0.45 + word.length * 0.08)) : previous.beats;
  const visible = highlights.slice(-8).map(part => {
    const before = words[part.index - 1];
    return { ...part, start: before ? before.index + before[0].length : 0 };
  });
  return { text, count, beats, highlights: visible };
}

function SpokenText({ children, delay, themeColors: { accentTextColor, textColor, textColor2 } }) {
  const progress = useSharedValue(delay ? -1 : 0);
  useEffect(() => {
    const fade = withTiming(1, { duration: VOICE_FADE_MS - (delay ? WORD_RISE_MS : 0) });
    progress.value = delay ? withDelay(delay, withSequence(withTiming(0, { duration: WORD_RISE_MS }), fade)) : fade;
    return () => cancelAnimation(progress);
  }, [progress, delay]);
  const style = useAnimatedStyle(() => ({
    color: interpolateColor(progress.value, [-1, 0, 1], [textColor2, accentTextColor, textColor]),
  }));
  return <Animated.Text style={style}>{children}</Animated.Text>;
}

function VoiceTranscript({ partial: { text, highlights }, status, themeColors, reduceMotion }) {
  const { fontScale } = useWindowDimensions();
  const scroll = useRef(null);
  return <ScrollView ref={scroll} scrollEnabled={false} showsVerticalScrollIndicator={false}
    style={[styles.transcript, { maxHeight: TYPE.body.lineHeight * 2 * fontScale }]}
    onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: false })}>
    <Text accessibilityLiveRegion={text ? 'none' : 'polite'} accessibilityLabel={text || status}
      style={[styles.spoken, { color: text ? themeColors.textColor : themeColors.textColor3 }]}>
      {reduceMotion || !highlights.length ? text || status : <>
        {text.slice(0, highlights[0].start)}
        {highlights.map(({ start, index, delay }, i) => (
          <SpokenText key={index} delay={delay} themeColors={themeColors}>
            {text.slice(start, highlights[i + 1]?.start)}
          </SpokenText>
        ))}
      </>}
    </Text>
  </ScrollView>;
}

const BAR_WIDTH = 4;
const BAR_GAP = 3;
const WAVE_HEIGHT = 28;
const WAVE_INSET = SPACE.xs;

function VoiceBar({ position, strength, color }) {
  const style = useAnimatedStyle(() => {
    const distance = Math.abs(position);
    const ripple = 0.76 + 0.24 * Math.cos(distance * 1.7 - strength.value * 4);
    const value = strength.value * ripple * (1 - distance * 0.055);
    return {
      opacity: 0.34 + 0.66 * value,
      transform: [{ scaleY: 1 + value * (WAVE_HEIGHT / BAR_WIDTH - 1) }],
    };
  });
  return <Animated.View style={[styles.bar, { backgroundColor: color }, style]} />;
}

function VoiceWaveform({ beats, listening, themeColors, reduceMotion }) {
  const [count, setCount] = useState(0);
  const strength = useSharedValue(0);
  useEffect(() => {
    if (!listening || !beats.length || reduceMotion) {
      strength.value = 0;
      return;
    }
    strength.value = withSequence(...beats.flatMap((beat, index) => [
      withTiming(beat, { duration: WORD_RISE_MS }),
      index === beats.length - 1 ? withTiming(0, { duration: 360 }) : withTiming(0.22, { duration: WORD_GAP_MS }),
    ]));
    return () => cancelAnimation(strength);
  }, [beats, listening, reduceMotion, strength]);
  return <View style={[styles.wave, !listening && styles.waveIdle]} accessibilityElementsHidden
    importantForAccessibility="no-hide-descendants" aria-hidden
    onLayout={event => {
      const width = event.nativeEvent.layout.width - WAVE_INSET * 2;
      setCount(Math.min(25, Math.floor((width + BAR_GAP) / (BAR_WIDTH + BAR_GAP))));
    }}>
    {Array.from({ length: count }, (_, index) => <VoiceBar key={index} position={index - (count - 1) / 2}
      strength={strength} color={themeColors.accentTextColor} />)}
  </View>;
}

const styles = StyleSheet.create({
  panel: { flexShrink: 1, borderRadius: RADIUS.surface, padding: SPACE.sm, minHeight: 0 },
  row: { flexDirection: 'row', alignItems: 'flex-end', gap: SPACE.xs, minWidth: 0 },
  command: { ...TYPE.body, fontSize: 16, flex: 1, minWidth: 0, minHeight: 44, paddingVertical: 11,
    paddingHorizontal: SPACE.xs, ...(Platform.OS === 'web' && { fieldSizing: 'content', resize: 'none' }) },
  round: { borderRadius: RADIUS.pill },
  voice: { gap: SPACE.xs },
  transcript: { flexGrow: 0, minHeight: 22, marginVertical: 11, marginHorizontal: SPACE.sm },
  spoken: { ...TYPE.body, fontSize: 16, includeFontPadding: false },
  wave: { flex: 1, minWidth: 0, height: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: BAR_GAP, overflow: 'hidden', paddingHorizontal: WAVE_INSET },
  waveIdle: { opacity: 0.5 },
  voiceStatus: { flex: 1, minWidth: 0, lineHeight: 44, textAlign: 'center' },
  bar: { width: BAR_WIDTH, height: BAR_WIDTH, borderRadius: BAR_WIDTH / 2 },
  details: { flexGrow: 0, flexShrink: 1, minHeight: 0 },
  options: { gap: SPACE.sm, padding: SPACE.sm },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACE.sm },
  tool: { flexGrow: 1, maxWidth: '100%' },
  preview: { ...TYPE.body, minHeight: 100, maxHeight: 180, textAlignVertical: 'top' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACE.xs },
  chipAction: { alignSelf: 'flex-start', maxWidth: '100%' },
  file: { gap: SPACE.xs },
});
