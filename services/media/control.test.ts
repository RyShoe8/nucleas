import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jwtVerify } from 'jose';
import { TrackSource, TrackType, ParticipantInfo, Room, TrackInfo } from 'livekit-server-sdk';
import { Media, projects, type Project, type Admin } from './control';
const config = { key: 'test', secret: 's'.repeat(45), url: 'wss://media.example/livekit' };
const project: Project = {
  id: 'one',
  key: 'a'.repeat(43),
  name: 'Game',
  callback: 'https://games.example/verify',
  callbackKey: 'b'.repeat(43),
  capacity: 6,
  camera: false,
  premium: true,
  screens: 3,
};
const second = { ...project, id: 'two', key: 'c'.repeat(43), callbackKey: 'd'.repeat(43), camera: true };
const claim = { room: 'a', name: 'Guest', subject: 'p', tier: 'free' as const };
function setup() {
  let now = Date.now(),
    allow = true,
    fail = false;
  const removed: string[] = [],
    rooms: Room[] = [],
    participants: ParticipantInfo[] = [];
  const admin: Admin = {
    async listRooms() {
      return rooms;
    },
    async listParticipants() {
      return participants;
    },
    async removeParticipant(_, identity) {
      removed.push(identity);
    },
    async updateParticipant() {
      return new ParticipantInfo();
    },
  };
  const service = new Media(
    config,
    [project, second],
    admin,
    async (_, init) => {
      if (fail) throw Error('Offline');
      const body = JSON.parse(String(init?.body));
      return Response.json({ allowed: body.members.map(() => allow) });
    },
    () => now,
  );
  const enter = (subject = 'p', tier: 'free' | 'premium' = 'free', p = project) =>
    service.join(service.issue(p, { ...claim, subject, tier }).ticket);
  return {
    service,
    admin,
    removed,
    rooms,
    participants,
    enter,
    advance: (ms: number) => {
      now += ms;
    },
    deny: () => {
      allow = false;
    },
    offline: () => {
      fail = true;
    },
  };
}
test('project secrets are distinct, scoped and required', () => {
  const { service } = setup();
  assert.throws(() => projects(JSON.stringify([project, { ...second, key: project.key }])));
  assert.throws(() => projects(JSON.stringify([{ ...project, callback: 'http://app.example' }])));
  assert.deepEqual(projects(JSON.stringify([project, second])), [project, second]);
  assert.throws(() => service.authorize(''));
  assert.throws(() => service.authorize(project.callbackKey));
  assert.equal(service.authorize(second.key), second);
  assert.throws(() => service.issue(project, { ...claim, room: '../meeting' }));
  assert.throws(() => service.issue({ ...project, premium: false }, { ...claim, tier: 'premium' }));
});
test('tickets are single-use and revalidated, with short, scoped grants', async () => {
  const { service, advance, enter, deny } = setup();
  const code = service.issue(project, claim).ticket;
  const a = await service.join(code);
  await assert.rejects(service.join(code), { status: 401 });
  await assert.rejects(enter(), { status: 409 });
  const b = await enter('p', 'free', second);
  const payload = async (token: string) =>
    (await jwtVerify(token, new TextEncoder().encode(config.secret))).payload;
  const x = await payload(a.token),
    y = await payload(b.token);
  assert.equal(x.exp! - x.iat!, 60);
  const grant = x.video as Record<string, unknown>,
    other = y.video as Record<string, unknown>;
  assert.notEqual(grant.room, other.room);
  assert.notEqual(x.sub, y.sub);
  assert.equal(grant.canPublishData, false);
  assert.deepEqual(grant.canPublishSources, ['microphone']);
  assert.deepEqual(other.canPublishSources, ['microphone', 'camera']);
  const old = service.issue(project, { ...claim, subject: 'expired' }).ticket;
  advance(45001);
  await assert.rejects(service.join(old), { status: 401 });
  deny();
  await assert.rejects(enter('removed'), { status: 403 });
});
test('a simultaneous free share cannot race a pending grant, premium slots are bounded', async () => {
  const { service, enter, admin } = setup();
  const [a, b, c, d, e] = await Promise.all([
    enter('a'),
    enter('b'),
    enter('c', 'premium'),
    enter('d', 'premium'),
    enter('e', 'premium'),
  ]);
  let resume!: () => void;
  const pending = new Promise<void>((resolve) => {
    resume = resolve;
  });
  admin.updateParticipant = async () => {
    await pending;
    return new ParticipantInfo();
  };
  const first = service.share(a.session, true);
  await assert.rejects(service.share(b.session, true), { status: 409 });
  resume();
  await first;
  await Promise.all([service.share(c.session, true), service.share(d.session, true)]);
  await assert.rejects(service.share(e.session, true), { status: 409 });
  await service.share(c.session, false);
  await service.share(e.session, true);
  assert.equal(service.usage(project).screens, 3);
  assert.equal(service.usage(second).screens, 0);
});
test('callback loss expires the grant and stale app clients are removed without touching meetings', async () => {
  const { service, advance, offline, enter, removed, rooms, participants } = setup();
  const guest = await enter();
  offline();
  advance(21000);
  await service.sweep();
  assert.equal(removed.length, 0);
  advance(40000);
  await service.sweep();
  assert.equal(removed.length, 1);
  await assert.rejects(service.share(guest.session, true), { status: 401 });
  rooms.push(new Room({ name: 'nucleas-office' }), new Room({ name: 'external-v1-stale' }));
  participants.push(new ParticipantInfo({ identity: 'orphan' }));
  await service.sweep();
  assert.deepEqual(removed.slice(1), ['orphan']);
});
test('oversized screen tracks are removed by the service', async () => {
  const { service, enter, rooms, participants, removed } = setup();
  const guest = await enter();
  const { payload } = await jwtVerify(guest.token, new TextEncoder().encode(config.secret));
  rooms.push(new Room({ name: (payload.video as { room: string }).room }));
  participants.push(
    new ParticipantInfo({
      identity: payload.sub,
      tracks: [
        new TrackInfo({ source: TrackSource.SCREEN_SHARE, type: TrackType.VIDEO, width: 1920, height: 1080 }),
      ],
    }),
  );
  await service.share(guest.session, true);
  await service.sweep();
  assert.deepEqual(removed, [payload.sub]);
});
