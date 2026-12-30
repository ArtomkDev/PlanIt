const LIVE_EDIT_PERMISSIONS = [
  'addClass', 'updateClass', 'changeTime', 'deleteClass', 'history', 'createBackup', 'undoEdit',
];

function validEditPermissions(list) {
  if (!Array.isArray(list) || !list.length || list.length > LIVE_EDIT_PERMISSIONS.length) return false;
  if (!list.includes('history') && (list.includes('createBackup') || list.includes('undoEdit'))) return false;
  const unique = new Set(list);
  return unique.size === list.length && [...unique].every(key => LIVE_EDIT_PERMISSIONS.includes(key));
}

function canEditLiveSchedule(member, permission) {
  if (member?.editAccess !== 'editor') return false;
  // Legacy grants predate the permissions field and include all original editor actions.
  const { editPermissions } = member;
  return editPermissions === undefined ? LIVE_EDIT_PERMISSIONS.includes(permission)
    : validEditPermissions(editPermissions) && editPermissions.includes(permission);
}

function canApplyAssistantChange(member, operation) {
  switch (operation) {
    case 'addClass':
      return canEditLiveSchedule(member, 'addClass');
    case 'renameClass':
    case 'changeRoom':
      return canEditLiveSchedule(member, 'updateClass');
    case 'moveClass':
    case 'shiftClass':
    case 'changeTime':
      return canEditLiveSchedule(member, 'changeTime');
    default:
      return false;
  }
}

function canEditLiveClass(member, operation) {
  const { action, values, edit } = operation || {};
  if (action === 'assistantEdit') {
    return Array.isArray(operation.changes) && operation.changes.length > 0
      && operation.changes.every(change => canApplyAssistantChange(member, change?.operation));
  }
  if (edit) {
    const allowed = key => canEditLiveSchedule(member, key);
    if (action === 'deleteClass') return allowed('deleteClass');
    if (action !== 'addClass' && action !== 'updateClass') return false;
    const actions = Object.values(edit.conflictActions || {});
    if ((edit.timing || actions.includes('swap')) && !allowed('changeTime')) return false;
    if (actions.includes('replace') && !allowed('deleteClass')) return false;
    if (action === 'addClass') return !!edit.lesson && allowed('addClass');
    if (edit.catalog && !allowed('updateClass')) return false;
    if (edit.slotNumbers?.length > 1 && !allowed('addClass')) return false;
    if (!edit.lesson) return !!(edit.catalog || edit.timing);
    // The server compares the full lesson with the source to authorize individual fields.
    return allowed('updateClass') || allowed('changeTime');
  }
  if (action === 'addClass' || action === 'deleteClass') return canEditLiveSchedule(member, action);
  if (action !== 'updateClass' || !values || typeof values !== 'object' || Array.isArray(values)) return false;
  const fields = Object.keys(values);
  return fields.length > 0 && fields.every(field => {
    if (field === 'startTime' || field === 'endTime') return canEditLiveSchedule(member, 'changeTime');
    return ['subjectId', 'room', 'building', 'type'].includes(field) && canEditLiveSchedule(member, 'updateClass');
  });
}

module.exports = { LIVE_EDIT_PERMISSIONS, validEditPermissions, canEditLiveSchedule, canEditLiveClass, canApplyAssistantChange };
