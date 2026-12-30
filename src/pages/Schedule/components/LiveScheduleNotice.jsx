import React, { useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { useIsFocused } from "@react-navigation/native";

import { DURATION, EXIT_DURATION } from "../../../config/motion";
import { useTimeFormat } from "../../../context/TimeFormatContext";
import usePresence from "../../../hooks/usePresence";
import { getLocale, t } from "../../../utils/i18n";
import { isLiveOwnerTask } from "../../../utils/liveScheduleData";
import { hasScheduleDataChanged } from "../../../utils/scheduleDataFingerprint";
import { formatLessonLocation } from "../../../utils/scheduleDisplay";
import { getLastMondayDate, getScheduleWeekNumbers, normalizeScheduleDate } from "../../../utils/scheduleTime";
import LessonChangeBar from "./LessonChangeBar";

const SCHEDULE_FIELDS = [
  "schedule", "dateLessons", "subjects", "teachers", "gradients", "start_time", "duration", "breaks",
  "slotDurations", "starting_week", "repeat", "name", "color", "icon",
];

// Compare only the shared content. A check mark belongs to the follower, and a private edit can change updatedAt.
function ownerTasks(schedule) {
  const tasks = new Map();
  for (const task of schedule.tasks || []) {
    if (!isLiveOwnerTask(schedule, task)) continue;
    const {
      completed: _completed, completedAt: _completedAt, completedDeadline: _deadline,
      createdAt: _createdAt, updatedAt: _updatedAt, ...content
    } = task;
    tasks.set(task.id, content);
  }
  return tasks;
}

function taskNotice(before, after) {
  const previous = ownerTasks(before);
  const current = ownerTasks(after);
  let change;
  for (const id of new Set([...previous.keys(), ...current.keys()])) {
    const old = previous.get(id);
    const next = current.get(id);
    if (!hasScheduleDataChanged(old, next)) continue;
    if (change) return { key: "share.live_tasks_updated" };
    change = {
      key: !old ? "share.live_task_added" : !next ? "share.live_task_removed" : "share.live_task_changed",
      note: (next || old).text,
    };
  }
  return change;
}

function* classDays(before, after) {
  const monday = getLastMondayDate();
  for (const week of getScheduleWeekNumbers(after.repeat)) {
    for (let day = 0; day < 7; day++) {
      const date = new Date(monday);
      date.setDate(monday.getDate() + day);
      yield { date, week };
    }
  }
  const dates = [...(before.dateLessons || []), ...(after.dateLessons || [])].map(entry => entry.date);
  for (const date of new Set(dates)) yield { date: normalizeScheduleDate(date) };
}

function describeChange(before, after) {
  const previous = before.schedule;
  const current = after.schedule;
  if (!SCHEDULE_FIELDS.some(field => hasScheduleDataChanged(previous[field], current[field]))) {
    return taskNotice(previous, current);
  }
  const summary = { key: "share.live_updated" };
  if (previous.repeat !== current.repeat || previous.starting_week !== current.starting_week) return summary;

  // A move or a series edit may affect several slots. Only name a single change when it is unambiguous.
  let change;
  for (const { date, week } of classDays(previous, current)) {
    const old = before.getPreparedDay(date, week).cards;
    const next = after.getPreparedDay(date, week).cards;
    for (let index = 0; index < Math.max(old.length, next.length); index++) {
      if (!hasScheduleDataChanged(old[index] ?? null, next[index] ?? null)) continue;
      if (change) return summary;
      const card = next[index] || old[index];
      const source = next[index] ? current : previous;
      const subject = source.subjects?.find(item => item.id === card.subjectId);
      change = {
        key: !old[index] ? "share.live_class_added" : !next[index] ? "share.live_class_removed" : "share.live_class_changed",
        name: subject?.name,
        room: card.data.room ?? subject?.room,
        building: card.data.building ?? subject?.building,
        date, week, time: card.timeInfo,
      };
    }
  }
  return change || summary;
}

export default function LiveScheduleNotice({ schedule, getPreparedDay, bottom, themeColors, lang, reduceMotion }) {
  const clock = useTimeFormat();
  const focused = useIsFocused();
  const [active, setActive] = useState(AppState.currentState === "active");
  const previous = useRef(null);
  const [notice, setNotice] = useState(null);
  const [shown, setShown] = useState(false);
  const { mounted, progress } = usePresence(shown, { enterDuration: DURATION.slow, exitDuration: EXIT_DURATION.base, reduceMotion });

  useEffect(() => {
    const subscription = AppState.addEventListener("change", state => setActive(state === "active"));
    return () => subscription.remove();
  }, []);
  useEffect(() => {
    const before = previous.current;
    if (!focused || !active) {
      previous.current = null;
      setShown(false);
      return;
    }
    previous.current = { schedule, getPreparedDay };
    if (!before || !(schedule.sourceVersion > before.schedule.sourceVersion)) return;
    const change = describeChange(before, previous.current);
    if (change) {
      setNotice(change);
      setShown(true);
    }
  }, [focused, active, schedule, getPreparedDay]);
  useEffect(() => {
    if (!shown) return undefined;
    const timer = setTimeout(() => setShown(false), 4500);
    return () => clearTimeout(timer);
  }, [shown, notice]);

  if (!mounted || !active || !focused) return null;
  const note = notice.date ? [
    notice.name,
    schedule.repeat > 1 && notice.week && t("common.week", lang, { week: notice.week }),
    notice.date.toLocaleDateString(getLocale(lang), notice.week ? { weekday: "short" } : { day: "numeric", month: "short" }),
    clock.range(notice.time.start, notice.time.end, "–"),
    formatLessonLocation(notice.building, notice.room, lang),
  ].filter(Boolean).join(" · ") : notice.note;
  return <LessonChangeBar text={t(notice.key, lang)} note={note} themeColors={themeColors}
    style={{ bottom, opacity: progress, transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [8, 0] }) }] }} />;
}
