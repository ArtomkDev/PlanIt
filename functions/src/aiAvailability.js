export const aiSettings = {
  assistant: '_internalTaskAssistant/settings',
  recognition: '_internalRecognition/settings',
};

// Only a service already enabled by the operator can be paused and resumed from the app.
export function aiState(settings) {
  if (settings?.enabled !== true || (settings.paused !== undefined && typeof settings.paused !== 'boolean')) {
    return 'disabled';
  }
  return settings.paused ? 'paused' : 'running';
}
