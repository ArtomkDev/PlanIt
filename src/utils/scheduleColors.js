import tinycolor from "tinycolor2";

import themes from "../config/themes";
import { colorWithAlpha, getGradientColor, resolveValidColor } from "./gradientColors";

export const getLessonColors = (lesson, schedule, fallback = themes.accentColors.grey) => {
  const subject = schedule?.subjects?.find((item) => item.id === lesson?.subjectId);
  const activeGrad = subject?.typeColor === "gradient"
    ? schedule?.gradients?.find((item) => item.id === subject.colorGradient) || null
    : null;
  const color = resolveValidColor(themes.accentColors[subject?.color] || subject?.color, fallback);
  return { activeGrad, subjectColor: getGradientColor(activeGrad, color) };
};

// New subjects take the first of these that no subject uses yet, so classes differ at a glance.
const SUBJECT_COLOR_ORDER = ["blue", "green", "orange", "violet", "pink", "teal", "amber", "red", "indigo", "lime", "sky", "fuchsia"];

export const getNextSubjectColor = (subjects = []) => {
  const used = new Set(subjects.map((subject) => subject?.color));
  return SUBJECT_COLOR_ORDER.find((key) => !used.has(key))
    || SUBJECT_COLOR_ORDER[subjects.length % SUBJECT_COLOR_ORDER.length];
};

export const getSubjectColorPatch = (subject, color) => ({
  typeColor: "color", color,
  ...(subject?.picture && { picture: null }),
  ...(subject?.pattern && { pattern: null }),
});

export const resolveScheduleColor =(schedule, fallback = themes.accentColors.blue) => {
  const rawColor = themes.accentColors[schedule?.color] || schedule?.color;
  const parsed = tinycolor(rawColor);
  return parsed.isValid() ? parsed.toHexString() : fallback;
};

export const scheduleColorWithAlpha = (color, alpha = 0.14) =>
  colorWithAlpha(color, alpha);
