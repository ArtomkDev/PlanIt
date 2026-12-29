import { generateId } from './idGenerator';
import { getScheduleCopyName } from './scheduleDisplay';
import { assignScheduleId } from './scheduleIdentity';

export function createScheduleCopy(schedule, existingSchedules, lang) {
  const copy = assignScheduleId(JSON.parse(JSON.stringify(schedule)), generateId());
  copy.name = getScheduleCopyName(schedule, existingSchedules, lang);
  delete copy.nameKey;
  delete copy.liveCode;
  delete copy.editAccess;
  delete copy.editPermissions;
  delete copy.liveCache;
  delete copy.sourceVersion;
  delete copy.includeTasks;
  delete copy.allowTasks;
  delete copy.completedOwnerTasks;
  delete copy.removedOwnerTasks;
  delete copy.deletedAt;
  // Every task in a copy belongs to its new owner.
  for (const task of copy.tasks || []) if (task) delete task.fromLiveOwner;
  copy.isDeleted = false;
  copy.version = 0;
  copy.baseVersion = 0;
  copy.lastModified = Date.now();
  copy.lastSynced = 0;
  return copy;
}
