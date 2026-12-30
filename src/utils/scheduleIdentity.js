export const assignScheduleId = (schedule, id) => ({
  ...schedule,
  id,
  ...(Array.isArray(schedule.tasks) ? {
    tasks: schedule.tasks.map((task) => (
      task.lessonRef?.scheduleId === schedule.id
        ? { ...task, lessonRef: { ...task.lessonRef, scheduleId: id } }
        : task
    )),
  } : {}),
});

export function createIndependentSchedule(schedule, id, name, now) {
  const copy = assignScheduleId(JSON.parse(JSON.stringify(schedule)), id);
  copy.name = name;
  delete copy.nameKey;
  delete copy.liveCode;
  delete copy.editAccess;
  delete copy.editPermissions;
  delete copy.liveCache;
  delete copy.sourceVersion;
  delete copy.projectionRevision;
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
  copy.lastModified = now;
  copy.lastSynced = 0;
  return copy;
}
