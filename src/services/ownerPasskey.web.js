export function getPasskeyIssue() {
  const api = globalThis.PublicKeyCredential;
  if (!api?.parseCreationOptionsFromJSON || !api.parseRequestOptionsFromJSON || !api.prototype?.toJSON
    || globalThis.top !== globalThis.self) return 'unsupported';
  return null;
}

export async function requestPasskey(options, registering, signal) {
  const issue = getPasskeyIssue();
  if (issue) throw new Error(issue);
  const api = globalThis.PublicKeyCredential;
  const result = registering
    ? await navigator.credentials.create({ publicKey: api.parseCreationOptionsFromJSON(options), signal })
    : await navigator.credentials.get({ publicKey: api.parseRequestOptionsFromJSON(options), signal });
  return result.toJSON();
}
