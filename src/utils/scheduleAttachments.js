const mapChanged = (items, transform) => {
  if (!Array.isArray(items)) return items;
  let result = items;
  items.forEach((item, index) => {
    const next = transform(item);
    if (next === item) return;
    if (result === items) result = items.slice();
    result[index] = next;
  });
  return result;
};

// A null result removes the field. An empty list keeps an explicit class override.
export const mapScheduleAttachments = (schedule, transform) => {
  if (!schedule) return schedule;
  const mapEntity = (entity) => {
    if (!Array.isArray(entity?.attachments)) return entity;
    const attachments = transform(entity.attachments);
    if (attachments === entity.attachments) return entity;
    const next = { ...entity };
    if (attachments === null) delete next.attachments;
    else next.attachments = attachments;
    return next;
  };

  let result = schedule;
  const update = (key, mapItem) => {
    const items = mapChanged(schedule[key], mapItem);
    if (items === schedule[key]) return;
    if (result === schedule) result = { ...schedule };
    result[key] = items;
  };
  update("subjects", mapEntity);
  update("tasks", mapEntity);
  update("schedule", (day) => {
    let next = day;
    for (const key of Object.keys(day || {})) {
      const lessons = mapChanged(day[key], mapEntity);
      if (lessons === day[key]) continue;
      if (next === day) next = { ...day };
      next[key] = lessons;
    }
    return next;
  });
  update("dateLessons", (entry) => {
    const lessons = mapChanged(entry?.lessons, mapEntity);
    return lessons === entry?.lessons ? entry : { ...entry, lessons };
  });
  return result;
};

export const getScheduleAttachmentLists = (schedule) => {
  const lists = [];
  mapScheduleAttachments(schedule, (attachments) => {
    lists.push(attachments);
    return attachments;
  });
  return lists;
};

// A previously attached file may be unavailable on this device. Only new references need a live library entry.
export const getAttachmentDraftError = (attachments, previous, library) => {
  for (const file of attachments) {
    const id = file.fileId || file.libraryId;
    if (!id) {
      if (!file.storagePath && file.storageMode !== "local") return "upload_incomplete";
      continue;
    }
    if (Array.isArray(previous) && previous.some(item => (item?.fileId || item?.libraryId) === id)) continue;
    if (!Array.isArray(library) || !library.some(item => item?.id === id)) return "library_changed";
  }
  return null;
};
