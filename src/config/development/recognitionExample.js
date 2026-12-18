import { t } from '../../utils/i18n';

export function recognitionExample(lang) {
  return {
    name: t('recognition.example_name', lang),
    repeat: 2,
    firstMonday: null,
    slots: [
      { number: 1, start: '08:30', end: '09:15' },
      { number: 2, start: '09:25', end: '10:10' },
    ],
    lessons: [
      { day: 1, slot: 1, weeks: [1, 2], subject: t('widget.preview_math', lang), room: '204' },
      { day: 1, slot: 2, weeks: [1], subject: t('widget.preview_physics', lang), room: '312' },
      { day: 1, slot: 2, weeks: [2], subject: t('widget.preview_code', lang), room: '108' },
    ],
  };
}
