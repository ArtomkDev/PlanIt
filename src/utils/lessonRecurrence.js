import {
  buildScheduleSlots,
  buildLessonTimes,
  materializeScheduleLessons,
  getScheduleWeekNumbers,
  normalizeScheduleRepeat,
} from "./scheduleTime";

const createId = () => (
  `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 9)}`
);

const getRepeatCount = (schedule) => normalizeScheduleRepeat(schedule?.repeat);

const getAllWeeks = (schedule) => getScheduleWeekNumbers(schedule?.repeat);

const normalizeWeeks = (weeks, schedule) => {
  const repeatCount = getRepeatCount(schedule);
  return [...new Set((Array.isArray(weeks) ? weeks : [])
    .map(Number)
    .filter((week) => Number.isInteger(week) && week >= 1 && week <= repeatCount))]
    .sort((left, right) => left - right);
};

export const normalizeLessonRecurrence = (value, schedule) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const id = typeof value.id === "string" ? value.id.trim() : "";
  if (!id) return null;

  const mode = value.mode === "all" ? "all" : "selected";
  const weeks = mode === "all" ? getAllWeeks(schedule) : normalizeWeeks(value.weeks, schedule);
  const overrides = [...new Set((Array.isArray(value.overrides) ? value.overrides : [])
    .filter((item) => typeof item === "string" && item.trim())
    .map((item) => item.trim()))];

  return {
    id,
    mode,
    weeks,
    ...(overrides.length > 0 ? { overrides } : {}),
  };
};

export const getLessonSeriesId = (lesson) => (
  lesson && typeof lesson === "object" && typeof lesson.recurrence?.id === "string"
    ? lesson.recurrence.id
    : null
);

const stableValue = (value) => {
  if (Array.isArray(value)) return value.map(stableValue);
  if (!value || typeof value !== "object") return value;
  return Object.keys(value)
    .filter((key) => key !== "recurrence")
    .sort()
    .reduce((result, key) => {
      result[key] = stableValue(value[key]);
      return result;
    }, {});
};

const getRawLesson = (lesson) => {
  if (!lesson || typeof lesson !== "object") return lesson;
  if (!lesson.data || typeof lesson.data !== "object") return lesson;
  if (lesson.data.subjectId || !lesson.subjectId) return lesson.data;
  return { ...lesson.data, subjectId: lesson.subjectId };
};

const getComparableLesson = (lesson) => {
  const rawLesson = getRawLesson(lesson);
  if (rawLesson === undefined || rawLesson === null) return rawLesson;
  if (typeof rawLesson !== "object") return { subjectId: String(rawLesson) };

  const comparable = { ...rawLesson };
  const subjectId = comparable.subjectId || comparable.subject || comparable.id;
  if (subjectId) {
    comparable.subjectId = String(subjectId);
    delete comparable.subject;
    delete comparable.id;
  }
  return comparable;
};

const getLessonSignature = (lesson) => JSON.stringify(stableValue(getComparableLesson(lesson)));

const findMatchingWeeks = (schedule, dayIndex, sourceLesson) => {
  const signature = getLessonSignature(sourceLesson);
  const day = schedule?.schedule?.[dayIndex] || {};
  return getAllWeeks(schedule).filter((week) => (
    (Array.isArray(day[`week${week}`]) ? day[`week${week}`] : [])
      .some((lesson) => getLessonSignature(lesson) === signature)
  ));
};

const findLegacySeriesMemberIndex = (lessons, signature, preferredIndex) => {
  if (!Array.isArray(lessons) || !signature) return -1;
  if (
    Number.isInteger(preferredIndex)
    && getLessonSignature(lessons[preferredIndex]) === signature
  ) {
    return preferredIndex;
  }

  const matches = lessons
    .map((lesson, index) => (getLessonSignature(lesson) === signature ? index : -1))
    .filter((index) => index >= 0);
  return matches.length === 1 ? matches[0] : -1;
};

export const getLessonRecurrenceSelection = (
  schedule,
  dayIndex,
  weekNumber,
  lesson,
) => {
  const rawLesson = getRawLesson(lesson);
  const normalized = normalizeLessonRecurrence(rawLesson?.recurrence, schedule);
  if (normalized) {
    if (normalized.mode === "selected" && normalized.weeks.length === 0) {
      return { ...normalized, weeks: [weekNumber] };
    }
    if (
      normalized.mode === "selected"
      && normalized.weeks.length === getRepeatCount(schedule)
    ) {
      return { ...normalized, mode: "all", weeks: getAllWeeks(schedule) };
    }
    return normalized;
  }

  if (!rawLesson || !Number.isInteger(lesson?.index)) {
    return { id: null, mode: "all", weeks: getAllWeeks(schedule) };
  }

  const matchingWeeks = findMatchingWeeks(schedule, dayIndex, rawLesson);
  const weeks = matchingWeeks.length > 0 ? matchingWeeks : [weekNumber];
  return {
    id: null,
    mode: weeks.length === getRepeatCount(schedule) ? "all" : "selected",
    weeks,
  };
};

export const getLessonSeriesContext = (schedule, dayIndex, weekNumber, lessonIndex) => {
  const day = schedule?.schedule?.[dayIndex] || {};
  const source = day[`week${weekNumber}`]?.[lessonIndex];
  if (!source) return { selection: { mode: 'selected', weeks: [weekNumber] }, members: [] };
  const selection = getLessonRecurrenceSelection(schedule, dayIndex, weekNumber, { index: lessonIndex, data: source });
  const signature = getLessonSignature(source);
  const members = getAllWeeks(schedule).flatMap(week => {
    const lessons = day[`week${week}`] || [];
    const index = selection.id
      ? lessons.findIndex(item => getLessonSeriesId(item) === selection.id)
      : findLegacySeriesMemberIndex(lessons, signature, lessonIndex);
    return index < 0 ? [] : [{ week, index, lesson: lessons[index] }];
  });
  return { selection, members };
};

const tagLegacySeries = (schedule, dayIndex, context) => {
  if (context.selection.id) return schedule;
  const recurrence = { ...context.selection, id: createId() };
  const day = { ...schedule.schedule[dayIndex] };
  for (const member of context.members) {
    const key = `week${member.week}`;
    day[key] = [...day[key]];
    const lesson = materializeScheduleLessons(schedule, day[key])[member.index];
    day[key][member.index] = { ...lesson, recurrence };
  }
  const grid = [...schedule.schedule];
  grid[dayIndex] = day;
  return { ...schedule, schedule: grid };
};

export const applyLessonEdit = (schedule, options) => {
  let source = schedule;
  let placement = options;
  const context = Number.isInteger(options.lessonIndex)
    ? getLessonSeriesContext(schedule, options.dayIndex, options.weekNumber, options.lessonIndex) : null;
  if (options.editScope === 'week' && Number.isInteger(options.lessonIndex)) {
    if (!context.members.length) return options.preview ? { conflicts: [], canSwap: false } : schedule;
    source = tagLegacySeries(schedule, options.dayIndex, context);
    const day = { ...source.schedule[options.dayIndex] };
    const sourceKey = `week${options.weekNumber}`;
    const original = day[sourceKey]?.[options.lessonIndex];
    if (!original) return options.preview ? { conflicts: [], canSwap: false } : schedule;
    const originalRecurrence = original.recurrence;
    const weeks = context.selection.weeks.filter(week => week !== options.weekNumber);
    const recurrence = { ...originalRecurrence, id: options.editId || createId(), mode: 'selected', weeks: [options.weekNumber] };
    for (const member of context.members) {
      const key = `week${member.week}`;
      day[key] = day[key].map((item, index) => index !== member.index ? item : {
        ...item, recurrence: key === sourceKey ? recurrence : { ...item.recurrence, mode: 'selected', weeks },
      });
    }
    const grid = [...source.schedule];
    grid[options.dayIndex] = day;
    source = { ...source, schedule: grid };
    placement = { ...options, selection: recurrence, previousSelection: recurrence };
  }
  const replacesOwnOverride = conflict => context?.members.find(member => member.week === conflict.week)
    ?.lesson?.recurrence?.overrides?.includes(getLessonSeriesId(conflict.lesson));
  if (options.preview) {
    const result = applyLessonRecurrence(source, placement);
    return { ...result, conflicts: result.conflicts.filter(conflict => !replacesOwnOverride(conflict)) };
  }
  const conflictActions = { ...options.conflictActions };
  if (options.lesson?.timeMode === 'slot') {
    for (const slotNumber of options.slotNumbers || [options.lesson.slotNumber]) {
      const preview = applyLessonRecurrence(source, { ...placement, lesson: { ...options.lesson, slotNumber }, preview: true });
      if (preview.conflicts.length && preview.conflicts.every(replacesOwnOverride)) conflictActions[slotNumber] = 'replace';
    }
  }
  const result = applyLessonSlotSelection(source, { ...placement, conflictActions });
  if (result === source) return schedule;
  if (options.editScope !== 'series' || !options.unchangedFields?.length || !context?.members.length) return result;
  const editedIds = new Set((result.schedule[options.dayIndex]?.[`week${options.weekNumber}`] || []).filter(item => (
    item.subjectId === options.lesson.subjectId && (options.lesson.timeMode === 'slot'
      ? (options.slotNumbers || [options.lesson.slotNumber]).includes(item.slotNumber)
      : item.startTime === options.lesson.startTime && item.endTime === options.lesson.endTime)
  )).map(getLessonSeriesId));
  const day = { ...result.schedule[options.dayIndex] };
  for (const member of context.members) {
    const key = `week${member.week}`;
    day[key] = day[key].map(item => {
      if (!editedIds.has(getLessonSeriesId(item))) return item;
      const next = { ...item };
      for (const field of options.unchangedFields) {
        if (member.lesson[field] === undefined) delete next[field];
        else next[field] = member.lesson[field];
      }
      return next;
    });
  }
  const grid = [...result.schedule];
  grid[options.dayIndex] = day;
  return { ...result, schedule: grid };
};

const getLessonRange = (schedule, lessons, index) => {
  const lessonTimes = buildLessonTimes(
    schedule?.start_time || "08:30",
    Number(schedule?.duration) || 45,
    Array.isArray(schedule?.breaks) ? schedule.breaks : [],
    lessons,
    schedule?.slotDurations,
  );
  const time = lessonTimes[index];
  if (!time?.start || !time?.end) return null;
  return { start: time.start, end: time.end };
};

const rangesOverlap = (left, right) => (
  left && right && left.start < right.end && right.start < left.end
);

const sortLessons = (schedule, lessons) => (
  lessons
    .map((lesson, originalIndex) => ({
      lesson,
      originalIndex,
      start: getLessonRange(schedule, lessons, originalIndex)?.start || "99:99",
    }))
    .sort((left, right) => left.start.localeCompare(right.start) || left.originalIndex - right.originalIndex)
    .map((item) => item.lesson)
);

const getTaskDayIndex = (lessonRef) => {
  const explicit = Number(lessonRef?.dayIndex);
  if (Number.isInteger(explicit)) return explicit;
  if (!lessonRef?.date) return null;
  const date = new Date(`${String(lessonRef.date).slice(0, 10)}T00:00:00`);
  return Number.isNaN(date.getTime()) ? null : (date.getDay() + 6) % 7;
};

const remapTasksForDay = (
  schedule,
  beforeDay,
  afterDay,
  dayIndex,
  sourceByLesson = null,
  replacementSeriesByLesson = null,
) => {
  if (!Array.isArray(schedule.tasks)) return schedule.tasks;

  return schedule.tasks.map((task) => {
    const ref = task?.lessonRef;
    if (!ref || typeof ref !== "object") return task;
    if (ref.scheduleId && schedule.id && ref.scheduleId !== schedule.id) return task;
    if (getTaskDayIndex(ref) !== dayIndex) return task;

    const weekKey = ref.weekKey;
    const before = Array.isArray(beforeDay?.[weekKey]) ? beforeDay[weekKey] : [];
    const after = Array.isArray(afterDay?.[weekKey]) ? afterDay[weekKey] : [];
    let oldIndex = Number(ref.lessonIndex);
    if (ref.seriesId) {
      const seriesIndex = before.findIndex((lesson) => getLessonSeriesId(lesson) === ref.seriesId);
      if (seriesIndex >= 0) oldIndex = seriesIndex;
    }
    if (!Number.isInteger(oldIndex) || before[oldIndex] === undefined) return task;

    const oldLesson = before[oldIndex];
    const seriesId = getLessonSeriesId(oldLesson);
    const replacementSeriesId = replacementSeriesByLesson?.get(oldLesson) || null;
    const targetSeriesId = seriesId || replacementSeriesId;
    let newIndex = targetSeriesId
      ? after.findIndex((lesson) => getLessonSeriesId(lesson) === targetSeriesId)
      : after.findIndex((lesson) => lesson === oldLesson || sourceByLesson?.get(lesson) === oldLesson);

    if (newIndex < 0 && !targetSeriesId) {
      const signature = getLessonSignature(oldLesson);
      const matches = after
        .map((lesson, index) => (getLessonSignature(lesson) === signature ? index : -1))
        .filter((index) => index >= 0);
      if (matches.length === 1) [newIndex] = matches;
    }

    if (newIndex < 0) {
      const nextTask = { ...task };
      delete nextTask.lessonRef;
      return nextTask;
    }

    const nextSeriesId = getLessonSeriesId(after[newIndex]);
    if (newIndex === oldIndex && ref.seriesId === nextSeriesId) return task;
    const nextLessonRef = {
      ...ref,
      lessonIndex: newIndex,
    };
    if (nextSeriesId) nextLessonRef.seriesId = nextSeriesId;
    else delete nextLessonRef.seriesId;

    return {
      ...task,
      lessonRef: nextLessonRef,
    };
  });
};

const materializeLessonTimes = (schedule, lessons, sourceByLesson) => {
  return materializeScheduleLessons(schedule, lessons).map((next, index) => {
    if (next) sourceByLesson.set(next, lessons[index]);
    return next;
  });
};

const addOverride = (lesson, seriesId, schedule) => {
  const existing = normalizeLessonRecurrence(lesson?.recurrence, schedule);
  if (!existing || existing.id === seriesId) return lesson;
  return {
    ...lesson,
    recurrence: {
      ...existing,
      overrides: [...new Set([...(existing.overrides || []), seriesId])],
    },
  };
};

const removeOverride = (lesson, seriesId, schedule) => {
  const recurrence = normalizeLessonRecurrence(lesson?.recurrence, schedule);
  if (!recurrence?.overrides?.includes(seriesId)) return lesson;
  const overrides = recurrence.overrides.filter((id) => id !== seriesId);
  const nextRecurrence = { ...recurrence };
  if (overrides.length > 0) nextRecurrence.overrides = overrides;
  else delete nextRecurrence.overrides;
  return { ...lesson, recurrence: nextRecurrence };
};

const ensureLegacyConflictSeries = (
  schedule,
  day,
  conflictLesson,
  sourceByLesson,
) => {
  const existing = normalizeLessonRecurrence(conflictLesson?.recurrence, schedule);
  if (existing) return { day, recurrence: existing };

  const signature = getLessonSignature(conflictLesson);
  const allWeeks = getAllWeeks(schedule);
  let preferredIndex = -1;
  allWeeks.some((week) => {
    preferredIndex = (day[`week${week}`] || []).indexOf(conflictLesson);
    return preferredIndex >= 0;
  });
  const memberIndices = new Map();
  allWeeks.forEach((week) => {
    const index = findLegacySeriesMemberIndex(day[`week${week}`], signature, preferredIndex);
    if (index >= 0) memberIndices.set(week, index);
  });
  const weeks = [...memberIndices.keys()];
  const recurrence = {
    id: createId(),
    mode: weeks.length === getRepeatCount(schedule) ? "all" : "selected",
    weeks,
  };
  const nextDay = { ...day };
  weeks.forEach((week) => {
    const weekKey = `week${week}`;
    nextDay[weekKey] = (nextDay[weekKey] || []).map((lesson, index) => {
      if (memberIndices.get(week) !== index) return lesson;
      const taggedLesson = { ...lesson, recurrence };
      if (sourceByLesson) {
        sourceByLesson.set(taggedLesson, sourceByLesson.get(lesson) || lesson);
      }
      return taggedLesson;
    });
  });
  return { day: nextDay, recurrence };
};

export const applyLessonRecurrence = (schedule, options) => {
  const {
    dayIndex,
    weekNumber,
    lessonIndex,
    lesson,
    selection,
    previousSelection,
  } = options;
  if (!schedule || !Number.isInteger(dayIndex) || !lesson || typeof lesson !== "object") return schedule;

  const repeatWeeks = getAllWeeks(schedule);
  if (!repeatWeeks.includes(weekNumber)) return schedule;
  const requestedWeeks = selection?.mode === "all"
    ? repeatWeeks
    : normalizeWeeks(selection?.weeks, schedule);
  const weeks = requestedWeeks.length > 0 ? requestedWeeks : [weekNumber];
  const recurrenceId = selection?.id || previousSelection?.id || getLessonSeriesId(lesson) || createId();
  const mode = selection?.mode === "all" ? "all" : "selected";
  const sourceWeekKey = `week${weekNumber}`;
  const beforeDay = schedule.schedule?.[dayIndex] || {};
  let nextDay = { ...beforeDay };
  const sourceByLesson = new Map();
  repeatWeeks.forEach((week) => {
    const key = `week${week}`;
    const lessons = Array.isArray(beforeDay[key]) ? beforeDay[key] : [];
    nextDay[key] = materializeLessonTimes(schedule, lessons, sourceByLesson);
  });

  const previousWeeks = previousSelection?.mode === "all"
    ? repeatWeeks
    : normalizeWeeks(previousSelection?.weeks, schedule);
  const sourceLesson = beforeDay?.[sourceWeekKey]?.[lessonIndex];
  const sourceSignature = sourceLesson ? getLessonSignature(sourceLesson) : null;
  const replacementSeriesByLesson = new Map();
  const legacyMemberIndices = new Map();

  if (sourceSignature) {
    previousWeeks.forEach((week) => {
      const key = `week${week}`;
      const index = findLegacySeriesMemberIndex(beforeDay[key], sourceSignature, lessonIndex);
      if (index >= 0) legacyMemberIndices.set(key, index);
    });
  }

  repeatWeeks.forEach((week) => {
    const key = `week${week}`;
    const lessons = Array.isArray(beforeDay[key]) ? beforeDay[key] : [];
    lessons.forEach((item, index) => {
      const belongsToSeries = getLessonSeriesId(item) === recurrenceId;
      const isSource = key === sourceWeekKey && Number.isInteger(lessonIndex) && index === lessonIndex;
      const isLegacySeriesMember = legacyMemberIndices.get(key) === index;
      if (belongsToSeries || isSource || isLegacySeriesMember) {
        replacementSeriesByLesson.set(item, recurrenceId);
      }
    });
  });

  repeatWeeks.forEach((week) => {
    const key = `week${week}`;
    nextDay[key] = nextDay[key].filter((item, index) => {
      if (getLessonSeriesId(item) === recurrenceId) return false;
      if (key === sourceWeekKey && Number.isInteger(lessonIndex) && index === lessonIndex) return false;
      return legacyMemberIndices.get(key) !== index;
    });
  });

  repeatWeeks.forEach((week) => {
    const key = `week${week}`;
    const existing = (beforeDay[key] || []).find((item) => getLessonSeriesId(item) === recurrenceId);
    const recurrence = normalizeLessonRecurrence(existing?.recurrence, schedule);
    nextDay = restoreOverridesForWeek(schedule, nextDay, week, recurrence?.overrides);
  });

  const candidateRange = getLessonRange(schedule, [lesson], 0);
  const swapRange = options.swapTiming ? getLessonRange(schedule, [options.swapTiming], 0) : null;
  const conflicts = weeks.flatMap((week) => {
    const lessons = nextDay[`week${week}`] || [];
    return lessons.flatMap((item, index) => item && rangesOverlap(candidateRange, getLessonRange(schedule, lessons, index))
      ? [{ week, index, lesson: item }] : []);
  });
  const canSwap = conflicts.length > 0 && !!swapRange && !rangesOverlap(candidateRange, swapRange)
    && weeks.every((week) => {
      const matches = conflicts.filter((item) => item.week === week);
      return matches.length === 0 || (matches.length === 1 && (nextDay[`week${week}`] || []).every((item, index) => (
        !item || matches.some((match) => match.index === index)
        || !rangesOverlap(swapRange, getLessonRange(schedule, nextDay[`week${week}`], index))
      )));
    });
  if (options.preview) return { conflicts, canSwap };
  if (options.conflictAction === 'swap' && conflicts.length > 0 && !canSwap) return schedule;

  for (const week of weeks) {
    const key = `week${week}`;
    let weekLessons = nextDay[key];
    let recurrenceOverrides = [];
    const candidateRecurrence = {
      id: recurrenceId,
      mode,
      weeks,
      ...(recurrenceOverrides.length > 0 ? { overrides: recurrenceOverrides } : {}),
    };
    const candidate = { ...lesson, recurrence: candidateRecurrence };
    const candidateRange = getLessonRange(schedule, [candidate], 0);
    let suppressCandidate = false;

    for (let index = 0; index < weekLessons.length; index += 1) {
      if (!weekLessons[index]) continue;
      const conflictRange = getLessonRange(schedule, weekLessons, index);
      if (!rangesOverlap(candidateRange, conflictRange)) continue;
      if (options.conflictAction === 'overlap') continue;

      if (options.conflictAction === 'replace') {
        const replacedSeries = normalizeLessonRecurrence(weekLessons[index].recurrence, schedule);
        if (replacedSeries?.mode === 'all') {
          recurrenceOverrides = [...new Set([...recurrenceOverrides, replacedSeries.id])];
        }
        weekLessons.splice(index, 1);
        index -= 1;
        continue;
      }
      if (options.conflictAction === 'swap') {
        const original = weekLessons[index];
        const moved = { ...original };
        for (const field of ['timeMode', 'slotNumber', 'startTime', 'endTime']) {
          delete moved[field];
          if (options.swapTiming[field] !== undefined) moved[field] = options.swapTiming[field];
        }
        sourceByLesson.set(moved, sourceByLesson.get(original) || original);
        weekLessons[index] = moved;
        continue;
      }

      const ensured = ensureLegacyConflictSeries(
        schedule,
        nextDay,
        weekLessons[index],
        sourceByLesson,
      );
      nextDay = ensured.day;
      weekLessons = nextDay[key];
      const conflictIndex = weekLessons.findIndex((item) => (
        getLessonSeriesId(item) === ensured.recurrence.id
        && rangesOverlap(candidateRange, getLessonRange(schedule, weekLessons, weekLessons.indexOf(item)))
      ));
      if (conflictIndex < 0) continue;

      const conflict = weekLessons[conflictIndex];
      const conflictRecurrence = normalizeLessonRecurrence(conflict.recurrence, schedule);
      if (mode === "all" && conflictRecurrence?.mode === "selected") {
        weekLessons[conflictIndex] = addOverride(conflict, recurrenceId, schedule);
        nextDay[key] = weekLessons;
        suppressCandidate = true;
        break;
      }

      if (mode === "selected" && conflictRecurrence?.mode === "all") {
        recurrenceOverrides = [...new Set([...recurrenceOverrides, conflictRecurrence.id])];
        weekLessons.splice(conflictIndex, 1);
        index -= 1;
      }
    }

    if (!suppressCandidate) {
      weekLessons = weekLessons.map((item) => removeOverride(item, recurrenceId, schedule));
      nextDay[key] = sortLessons(schedule, [
        ...weekLessons,
        {
          ...lesson,
          recurrence: {
            id: recurrenceId,
            mode,
            weeks,
            ...(recurrenceOverrides.length > 0 ? { overrides: recurrenceOverrides } : {}),
          },
        },
      ]);
    }
  }

  repeatWeeks.filter((week) => !weeks.includes(week)).forEach((week) => {
    const key = `week${week}`;
    nextDay[key] = nextDay[key].map((item) => removeOverride(item, recurrenceId, schedule));
  });

  const nextGrid = [...(schedule.schedule || [])];
  nextGrid[dayIndex] = nextDay;
  const nextSchedule = { ...schedule, schedule: nextGrid };
  if (Array.isArray(schedule.tasks)) {
    nextSchedule.tasks = remapTasksForDay(
      schedule,
      beforeDay,
      nextDay,
      dayIndex,
      sourceByLesson,
      replacementSeriesByLesson,
    );
  }
  return nextSchedule;
};

export const applyLessonSlotSelection = (schedule, options) => {
  if (options.lesson?.timeMode !== 'slot') return applyLessonRecurrence(schedule, options);
  const slotNumbers = [...new Set(options.slotNumbers || [options.lesson.slotNumber])];
  const slots = buildScheduleSlots(schedule?.start_time, schedule?.duration, schedule?.breaks, schedule?.slotDurations);
  if (!slotNumbers.length || slotNumbers.some(number => !slots.some(slot => slot.number === number))) return schedule;

  for (const slotNumber of slotNumbers) {
    const preview = applyLessonRecurrence(schedule, {
      ...options, lesson: { ...options.lesson, slotNumber }, preview: true,
    });
    const action = options.conflictActions?.[slotNumber];
    if (preview.conflicts.length && action !== 'replace'
      && !(action === 'swap' && slotNumbers.length === 1 && preview.canSwap)) return schedule;
  }

  // Keep task links on the edited series; each additional slot gets its own series.
  return slotNumbers.reduce((current, slotNumber, index) => applyLessonRecurrence(current, {
    ...options,
    lesson: { ...options.lesson, slotNumber, ...(index > 0 ? { recurrence: undefined } : {}) },
    lessonIndex: index === 0 ? options.lessonIndex : null,
    selection: index === 0 ? options.selection : { ...options.selection, id: createId() },
    previousSelection: index === 0 ? options.previousSelection : undefined,
    conflictAction: options.conflictActions?.[slotNumber],
  }), schedule);
};

const restoreOverridesForWeek = (schedule, day, weekNumber, overrideIds) => {
  if (!Array.isArray(overrideIds) || overrideIds.length === 0) return day;
  const weekKey = `week${weekNumber}`;
  let nextDay = { ...day, [weekKey]: [...(day[weekKey] || [])] };

  overrideIds.forEach((seriesId) => {
    if (nextDay[weekKey].some((lesson) => getLessonSeriesId(lesson) === seriesId)) return;
    let template = null;
    Object.values(nextDay).some((lessons) => {
      if (!Array.isArray(lessons)) return false;
      template = lessons.find((lesson) => getLessonSeriesId(lesson) === seriesId) || null;
      return !!template;
    });
    const recurrence = normalizeLessonRecurrence(template?.recurrence, schedule);
    if (!template || !recurrence?.weeks.includes(weekNumber)) return;
    nextDay[weekKey] = sortLessons(schedule, [
      ...nextDay[weekKey],
      { ...template, recurrence: { ...recurrence, overrides: undefined } },
    ]);
  });

  return nextDay;
};

const getWeeklySeriesTemplates = (schedule, day) => {
  const templates = new Map();
  Object.entries(day || {}).forEach(([weekKey, lessons]) => {
    if (!/^week\d+$/.test(weekKey) || !Array.isArray(lessons)) return;
    lessons.forEach((lesson) => {
      const recurrence = normalizeLessonRecurrence(lesson?.recurrence, schedule);
      if (recurrence?.mode === "all" && !templates.has(recurrence.id)) {
        templates.set(recurrence.id, { ...lesson, recurrence });
      }
    });
  });
  return templates;
};

export const reconcileScheduleRepeat = (schedule, previousRepeat = schedule?.repeat) => {
  if (!schedule || typeof schedule !== "object") return schedule;

  const repeat = normalizeScheduleRepeat(schedule.repeat);
  const normalizedSchedule = { ...schedule, repeat };
  if (
    (
      normalizeScheduleRepeat(previousRepeat) === repeat
      && Number(previousRepeat) === repeat
    )
    || !Array.isArray(schedule.schedule)
  ) {
    return normalizedSchedule;
  }

  const weeks = getAllWeeks(normalizedSchedule);
  const nextGrid = schedule.schedule.map((day) => {
    const beforeDay = day && typeof day === "object" ? day : {};
    const templates = getWeeklySeriesTemplates(normalizedSchedule, beforeDay);
    const nextDay = Object.fromEntries(
      Object.entries(beforeDay).filter(([key]) => !/^week\d+$/.test(key)),
    );

    weeks.forEach((week) => {
      const weekKey = `week${week}`;
      const existingLessons = Array.isArray(beforeDay[weekKey]) ? beforeDay[weekKey] : [];
      let weekLessons = existingLessons.map((lesson) => {
        const recurrence = normalizeLessonRecurrence(lesson?.recurrence, normalizedSchedule);
        if (!recurrence) return lesson;
        if (recurrence.mode === "selected" && !recurrence.weeks.includes(week)) return null;
        return { ...lesson, recurrence };
      }).filter(Boolean);

      templates.forEach((template, seriesId) => {
        if (weekLessons.some((lesson) => getLessonSeriesId(lesson) === seriesId)) return;
        const isOverridden = weekLessons.some((lesson) => {
          const recurrence = normalizeLessonRecurrence(lesson?.recurrence, normalizedSchedule);
          return recurrence?.mode === "selected" && recurrence.overrides?.includes(seriesId);
        });
        if (isOverridden) return;

        weekLessons = sortLessons(normalizedSchedule, [
          ...weekLessons,
          {
            ...template,
            recurrence: {
              ...template.recurrence,
              mode: "all",
              weeks,
            },
          },
        ]);
      });

      nextDay[weekKey] = weekLessons;
    });

    return nextDay;
  });

  const nextSchedule = { ...normalizedSchedule, schedule: nextGrid };
  if (Array.isArray(schedule.tasks)) {
    nextSchedule.tasks = nextGrid.reduce(
      (tasks, afterDay, dayIndex) => remapTasksForDay(
        { ...normalizedSchedule, tasks },
        schedule.schedule[dayIndex] || {},
        afterDay,
        dayIndex,
      ),
      schedule.tasks,
    );
  }

  return nextSchedule;
};

export const deleteLessonRecurrence = (schedule, options) => {
  const { dayIndex, weekNumber, lessonIndex, scope = "occurrence" } = options;
  if (!getAllWeeks(schedule).includes(weekNumber)) return null;
  const weekKey = `week${weekNumber}`;
  const beforeDay = schedule?.schedule?.[dayIndex];
  const target = beforeDay?.[weekKey]?.[lessonIndex];
  if (!target) return schedule;

  const recurrence = normalizeLessonRecurrence(target.recurrence, schedule);
  if (!recurrence) {
    if (scope !== 'series') return null;
    const context = getLessonSeriesContext(schedule, dayIndex, weekNumber, lessonIndex);
    return deleteLessonRecurrence(tagLegacySeries(schedule, dayIndex, context), options);
  }

  let nextDay = { ...beforeDay };
  const sourceByLesson = new Map();
  const overridesByWeek = new Map();
  getAllWeeks(schedule).forEach((week) => {
    const key = `week${week}`;
    const lessons = materializeLessonTimes(schedule, Array.isArray(beforeDay[key]) ? beforeDay[key] : [], sourceByLesson);
    const member = lessons.find((lesson) => getLessonSeriesId(lesson) === recurrence.id);
    const memberRecurrence = normalizeLessonRecurrence(member?.recurrence, schedule);
    if (memberRecurrence?.overrides?.length > 0) {
      overridesByWeek.set(week, memberRecurrence.overrides);
    }
    nextDay[key] = scope === "series"
      ? lessons.filter((lesson) => getLessonSeriesId(lesson) !== recurrence.id)
      : (key === weekKey ? lessons.filter((_, index) => index !== lessonIndex) : [...lessons]);
  });

  if (scope === "occurrence") {
    const remainingWeeks = recurrence.weeks.filter((week) => week !== weekNumber);
    getAllWeeks(schedule).forEach((week) => {
      const key = `week${week}`;
      nextDay[key] = nextDay[key].map((lesson) => {
        if (getLessonSeriesId(lesson) !== recurrence.id) return lesson;
        return {
          ...lesson,
          recurrence: {
            ...lesson.recurrence,
            mode: "selected",
            weeks: remainingWeeks,
          },
        };
      });
    });
  } else {
    getAllWeeks(schedule).forEach((week) => {
      const key = `week${week}`;
      nextDay[key] = nextDay[key].map((lesson) => {
        const itemRecurrence = normalizeLessonRecurrence(lesson.recurrence, schedule);
        if (!itemRecurrence?.overrides?.includes(recurrence.id)) return lesson;
        const overrides = itemRecurrence.overrides.filter((id) => id !== recurrence.id);
        return {
          ...lesson,
          recurrence: {
            ...itemRecurrence,
            ...(overrides.length > 0 ? { overrides } : { overrides: undefined }),
          },
        };
      });
    });
  }

  const affectedWeeks = scope === "series" ? recurrence.weeks : [weekNumber];
  affectedWeeks.forEach((week) => {
    const overrideIds = scope === "series"
      ? overridesByWeek.get(week)
      : recurrence.overrides;
    nextDay = restoreOverridesForWeek(schedule, nextDay, week, overrideIds);
  });

  const nextGrid = [...schedule.schedule];
  nextGrid[dayIndex] = nextDay;
  const nextSchedule = { ...schedule, schedule: nextGrid };
  if (Array.isArray(schedule.tasks)) {
    nextSchedule.tasks = remapTasksForDay(schedule, beforeDay, nextDay, dayIndex, sourceByLesson);
  }
  return nextSchedule;
};
