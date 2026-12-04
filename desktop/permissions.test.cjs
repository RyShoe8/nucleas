const { test } = require('node:test');
const assert = require('node:assert/strict');
const { installPermissions } = require('./permissions.cjs');
function fixture(preferences = {}, answer = { response: 1, checkboxChecked: true }) {
  let check, request, prompts = 0, saves = 0;
  const api = installPermissions({ preferences, profile: { setPermissionCheckHandler: fn => check = fn, setPermissionRequestHandler: fn => request = fn },
    save: () => saves++, parentFor: () => null, prompt: async () => { prompts++; return answer; } });
  return { api, preferences, check: (...args) => check(...args), prompts: () => prompts, saves: () => saves,
    request: (types = ['audio'], url = 'https://nucleas.app/run') => new Promise(resolve => request({ getURL: () => url }, 'media', resolve, { requestingUrl: url, mediaTypes: types })) };
}
test('explicit microphone consent survives a new session and stays separate from camera access', async () => {
  const prefs = {}, first = fixture(prefs);
  assert.equal(await first.request(), true); assert.equal(prefs.microphoneApproved, true); assert.equal(first.saves(), 1);
  const second = fixture(JSON.parse(JSON.stringify(prefs)));
  assert.equal(await second.request(), true); assert.equal(second.prompts(), 0);
  assert.equal(second.check(null, 'media', 'https://nucleas.app', { mediaType: 'audio' }), true);
  assert.equal(second.check(null, 'media', 'https://nucleas.app', { mediaType: 'video' }), false);
  await second.request(['video']); assert.equal(second.prompts(), 1);
  await second.request(['audio', 'video']); assert.equal(second.prompts(), 1);
  assert.equal(await second.request(['audio'], 'https://other.example'), false);
});
test('declining and opting out of remembering never persist permission', async () => {
  const no = fixture({}, { response: 0, checkboxChecked: true });
  assert.equal(await no.request(), false); assert.equal(no.preferences.microphoneApproved, undefined);
  const once = fixture({}, { response: 1, checkboxChecked: false });
  await once.request(); await once.request(); assert.equal(once.prompts(), 1); assert.equal(once.preferences.microphoneApproved, undefined);
});
test('simultaneous voice requests share one dialog and forgotten grants prompt again', async () => {
  const f = fixture();
  assert.deepEqual(await Promise.all([f.request(), f.request()]), [true, true]); assert.equal(f.prompts(), 1);
  f.api.forgetMicrophone(); assert.equal(f.preferences.microphoneApproved, undefined);
  await f.request(); assert.equal(f.prompts(), 2);
});
