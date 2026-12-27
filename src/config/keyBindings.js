// Web keyboard actions the user can rebind in Settings; the keys are written the way they are shown ("Ctrl+,", "G S").
// `scope` is where an action works: `app` on every tab, otherwise only while that tab is shown, so one key may do
// different things on different tabs. `fixed` actions are listed but keep their keys; `repeats` actions run again
// while the key is held.
export const KEY_BINDING_SCOPES = Object.freeze(['app', 'schedule', 'tasks']);

export const KEY_BINDING_ACTIONS = Object.freeze([
  { id: 'goSchedule', scope: 'app', defaultKeys: 'G S' },
  { id: 'goTasks', scope: 'app', defaultKeys: 'G T' },
  { id: 'openSettings', scope: 'app', defaultKeys: 'Ctrl+,' },
  { id: 'toggleSidebar', scope: 'app', defaultKeys: 'Ctrl+\\' },
  { id: 'today', scope: 'schedule', defaultKeys: 'T' },
  { id: 'previous', scope: 'schedule', defaultKeys: '←', repeats: true },
  { id: 'next', scope: 'schedule', defaultKeys: '→', repeats: true },
  { id: 'viewDay', scope: 'schedule', defaultKeys: 'D' },
  { id: 'viewWeek', scope: 'schedule', defaultKeys: 'W' },
  { id: 'viewCycle', scope: 'schedule', defaultKeys: 'C' },
  { id: 'weekZoomIn', scope: 'schedule', defaultKeys: 'Alt+=', repeats: true },
  { id: 'weekZoomOut', scope: 'schedule', defaultKeys: 'Alt+-', repeats: true },
  { id: 'weekZoomReset', scope: 'schedule', defaultKeys: 'Alt+0' },
  { id: 'newClass', scope: 'schedule', defaultKeys: 'N' },
  { id: 'editClass', scope: 'schedule', defaultKeys: 'E' },
  { id: 'undoChange', scope: 'schedule', defaultKeys: 'Ctrl+Z', fixed: true, repeats: true },
  { id: 'redoChange', scope: 'schedule', defaultKeys: 'Ctrl+Shift+Z', fixed: true, repeats: true },
  { id: 'copyClass', scope: 'schedule', defaultKeys: 'Ctrl+C', fixed: true },
  { id: 'pasteClass', scope: 'schedule', defaultKeys: 'Ctrl+V', fixed: true },
  { id: 'scheduleHelp', scope: 'schedule', defaultKeys: 'Shift+/' },
  { id: 'closePanel', scope: 'schedule', defaultKeys: 'Esc', fixed: true },
  { id: 'newTask', scope: 'tasks', defaultKeys: 'N' },
]);
