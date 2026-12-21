const { test } = require('node:test');
const assert = require('node:assert/strict');
const { trustedRemote, externalUrl, appPage, desktopLink, moduleRequest, visibleBounds } = require('./policy.cjs');
test('native bridge trusts only the exact Nucleas origin', () => {
  assert.equal(trustedRemote('https://nucleas.app/os/desktop'), true);
  for (const url of ['http://nucleas.app', 'https://nucleas.app.evil.example', 'file:///C:/secret', 'javascript:alert(1)']) assert.equal(trustedRemote(url), false);
});
test('only Nucleas pages open in their own app window', () => {
  assert.equal(appPage('https://nucleas.app/desktop/form-fill/index.html#handoff'),false);
  for (const url of ['https://nucleas.app/recordings/abc', 'https://nucleas.app/assets?projectId=p1']) assert.equal(appPage(url), true, url);
  for (const url of ['https://nucleas.app/api/os/content/gmail/start', 'https://nucleas.app/login', 'https://nucleas.app/', 'https://nucleas.app/desktop/download', 'https://example.com/recordings/abc', 'http://nucleas.app/assets', 'javascript:alert(1)']) assert.equal(appPage(url), false, url);
});
test('external links cannot execute native protocols', () => {
  for (const url of ['file:///C:/Windows', 'javascript:alert(1)', 'ms-excel:test', 'https://user:pass@example.com']) assert.equal(externalUrl(url), false);
  assert.equal(externalUrl('https://example.com'), true);
});
test('windows deduplicate identical app context and reject arbitrary payloads', () => {
  const catalog = [{ id: 'company' }];
  const a = moduleRequest({ moduleId: 'company', payload: { b: '2', a: '1' } }, catalog);
  assert.equal(a.key, moduleRequest({ moduleId: 'company', payload: { a: '1', b: '2' } }, catalog).key);
  assert.equal(moduleRequest({ moduleId: 'shell' }, catalog), null);
  assert.equal(moduleRequest({ moduleId: 'company', payload: { value: {} } }, catalog), null);
});
test('removed monitors cannot strand a saved window off-screen', () => {
  assert.deepEqual(visibleBounds({ x: 3000, y: -400, width: 1100, height: 900 }, [{ x: 0, y: 0, width: 1920, height: 1080 }]), { x: 820, y: 0, width: 1100, height: 900 });
});

test('new app windows retain their requested size without saved coordinates', () => {
  const result = visibleBounds({ width: 1120, height: 780 }, [{ x: 0, y: 0, width: 1920, height: 1080 }]);
  assert.equal(result.width, 1120);
  assert.equal(result.height, 780);
  assert.ok(Number.isFinite(result.x) && Number.isFinite(result.y));
});

test('opens trusted workflow links in the native module with their exact context', () => {
  const catalog = [{ id: 'company' }, { id: 'office' }];
  const url = new URL('https://nucleas.app/os/desktop?module=company');
  url.searchParams.set('payload', JSON.stringify({ companyId: 'c', section: 'analytics' }));
  assert.deepEqual(desktopLink(url.href, catalog).payload, { companyId: 'c', section: 'analytics' });
  assert.equal(desktopLink('https://nucleas.app/os', catalog).moduleId, 'office');
  url.searchParams.set('payload', '{');
  assert.equal(desktopLink(url.href, catalog), null);
  assert.equal(desktopLink('https://example.com/os/desktop?module=company', catalog), null);
});
test('a job has one window whichever screen or notification opened it', () => {
  const catalog = [{ id: 'work' }, { id: 'desk' }, { id: 'company' }], jobId = 'a'.repeat(24);
  const key = (moduleId, payload) => moduleRequest({ moduleId, payload }, catalog).key;
  const job = key('work', { jobId });
  assert.equal(key('desk', { jobId, role: 'marketing', deskTool: 'work' }), job);
  assert.equal(key('work', { jobId, jobTitle: 'Link building' }), job);
  assert.notEqual(key('work', { jobId, runId: 'r' }), job);
  assert.notEqual(key('work', { view: 'review' }), job);
  assert.notEqual(key('work', { jobId, create: '1' }), job);
});
