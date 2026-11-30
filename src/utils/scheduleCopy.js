import { generateId } from './idGenerator';
import { getScheduleCopyName } from './scheduleDisplay';
import { assignScheduleId } from './scheduleIdentity';

export function createScheduleCopy(schedule, existingSchedules, lang) {
  const copy = assignScheduleId(JSON.parse(JSON.stringify(schedule)), generateId());
  copy.name = getScheduleCopyName(schedule, existingSchedules, lang);
  delete copy.nameKey;
  delete copy.deletedAt;
  copy.isDeleted = false;
  copy.version = 0;
  copy.baseVersion = 0;
  copy.lastModified = Date.now();
  copy.lastSynced = 0;
  return copy;
}
