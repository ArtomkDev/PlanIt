export const getScheduleAttachmentLists = (schedule) => (
  [
    ...(schedule?.subjects || []),
    ...(schedule?.tasks || []),
    ...(schedule?.schedule || []).flatMap((day) => Object.values(day || {})
      .flatMap((lessons) => Array.isArray(lessons) ? lessons : [])),
  ].flatMap((entity) => Array.isArray(entity?.attachments) ? [entity.attachments] : [])
);
