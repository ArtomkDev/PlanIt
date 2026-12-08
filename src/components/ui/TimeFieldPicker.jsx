import { formatMinutesToTime, parseTimeToMinutes } from "../../utils/scheduleTime";

export function timeStringToDate(time, fallback = "08:00") {
  const minutes = parseTimeToMinutes(time) ?? parseTimeToMinutes(fallback) ?? 0;
  const date = new Date();
  date.setHours(0, minutes, 0, 0);
  return date;
}

export function dateToTimeString(date) {
  if (!(date instanceof Date) || !Number.isFinite(date.getTime())) return null;
  return formatMinutesToTime(date.getHours() * 60 + date.getMinutes());
}
