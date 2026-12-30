import { generateId } from './idGenerator';
import { getScheduleCopyName } from './scheduleDisplay';
import { createIndependentSchedule } from './scheduleIdentity';

export function createScheduleCopy(schedule, existingSchedules, lang) {
  const name = getScheduleCopyName(schedule, existingSchedules, lang);
  return createIndependentSchedule(schedule, generateId(), name, Date.now());
}
