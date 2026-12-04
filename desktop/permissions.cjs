const { trustedRemote } = require('./policy.cjs');

/** Persist only explicit audio-only consent. Camera permission is never inherited from a mic grant. */
function installPermissions({ profile, preferences, save, prompt, parentFor, changed = () => {} }) {
  const allowedThisRun = new Set(), pending = new Map();
  function keyFor(permission, details) {
    if (permission !== 'media') return permission;
    const types = details.mediaTypes;
    return Array.isArray(types) && types.length === 1 && types[0] === 'audio' ? 'microphone' : 'camera-or-media';
  }
  profile.setPermissionCheckHandler((_contents, permission, origin, details = {}) => {
    if (!trustedRemote(origin)) return false;
    if (permission === 'media') return details.mediaType === 'audio' && preferences.microphoneApproved === true;
    return ['notifications', 'clipboard-sanitized-write'].includes(permission);
  });
  let generation = 0;
  profile.setPermissionRequestHandler(async (contents, permission, callback, details) => {
    if (!trustedRemote(contents.getURL()) || !trustedRemote(details.requestingUrl) || !['media', 'notifications', 'clipboard-sanitized-write'].includes(permission)) return callback(false);
    const key = keyFor(permission, details);
    if (key === 'microphone' && preferences.microphoneApproved === true || allowedThisRun.has(key)) return callback(true);
    const atStart = generation;
    if (!pending.has(key)) {
      const request = (async () => {
        const parent = parentFor(contents);
        const audio = key === 'microphone';
        const choice = await prompt(parent, {
          type: 'question', buttons: ['Not now', audio ? 'Allow microphone' : 'Allow'], defaultId: 0, cancelId: 0,
          message: `Allow Nucleas to use ${audio ? 'your microphone' : permission === 'media' ? 'your camera or requested media devices' : permission}?`,
          ...(audio ? { checkboxLabel: 'Remember on this Windows profile', checkboxChecked: true, detail: 'Only nucleas.app can use this approval. Camera access stays separate. Forget this approval from the Nucleas tray menu.' } : {}),
        });
        if (generation !== atStart || choice.response !== 1) return false;
        allowedThisRun.add(key);
        if (audio && choice.checkboxChecked) { preferences.microphoneApproved = true; save(); changed(); }
        return true;
      })().catch(() => false);
      pending.set(key, request);
      void request.finally(() => { if (pending.get(key) === request) pending.delete(key); });
    }
    callback(await pending.get(key));
  });
  return { forgetMicrophone() { generation++; allowedThisRun.delete('microphone'); pending.delete('microphone'); delete preferences.microphoneApproved; save(); changed(); } };
}
module.exports = { installPermissions };
