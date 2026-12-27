import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import { TrackSource, TrackType, type RoomServiceClient } from 'livekit-server-sdk';
import { voiceToken } from '../../src/lib/comms/voiceToken';

export type Project = {
  id: string;
  key: string;
  name: string;
  callback: string;
  callbackKey: string;
  capacity: number;
  camera: boolean;
  premium: boolean;
  screens: number;
};
type Claim = { room: string; subject: string; name: string; tier: 'free' | 'premium' };
type Ticket = Claim & { project: Project; expires: number };
type Session = Ticket & {
  identity: string;
  scope: string;
  lastSeen: number;
  checkAt: number;
  sharing: boolean;
  changed: number;
  busy: boolean;
};
export type Admin = Pick<
  RoomServiceClient,
  'listRooms' | 'listParticipants' | 'removeParticipant' | 'updateParticipant'
>;
const random = () => randomBytes(32).toString('base64url');
const id = /^[A-Za-z0-9_-]{1,96}$/;
const digest = (value: string) => createHash('sha256').update(value).digest();
const secret = /^[A-Za-z0-9_-]{43,128}$/;
const managed = 'external-v1-';
export class Failure extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export function projects(raw: string): Project[] {
  const values = JSON.parse(raw);
  const keys = new Set<string>();
  if (!Array.isArray(values) || !values.length) throw Error('Missing media projects');
  for (const p of values) {
    const url = new URL(p.callback);
    if (
      typeof p.id !== 'string' ||
      !id.test(p.id) ||
      typeof p.name !== 'string' ||
      !p.name.trim() ||
      p.name.length > 60 ||
      !secret.test(p.key) ||
      !secret.test(p.callbackKey) ||
      p.key === p.callbackKey ||
      [p.id, p.key, p.callbackKey].some((k) => typeof k !== 'string' || keys.has(k)) ||
      typeof p.camera !== 'boolean' ||
      typeof p.premium !== 'boolean' ||
      !Number.isInteger(p.capacity) ||
      p.capacity < 1 ||
      p.capacity > 500 ||
      !Number.isInteger(p.screens) ||
      p.screens < 1 ||
      p.screens > 8 ||
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      throw Error('Invalid media project configuration');
    for (const k of [p.id, p.key, p.callbackKey]) keys.add(k);
  }
  return values;
}

// A single VPS process owns reservations. Claim a slot before any await.
// SFU state is reconciled independently of the browser, including after a restart.
export class Media {
  private tickets = new Map<string, Ticket>();
  private sessions = new Map<string, Session>();
  private rates = new Map<string, { minute: number; count: number }>();
  private sweeping = false;
  constructor(
    private config: { key: string; secret: string; url: string },
    private clients: Project[],
    private admin: Admin,
    private request: typeof fetch = fetch,
    private clock = Date.now,
  ) {}

  authorize(bearer: string) {
    const hash = digest(bearer);
    const project = this.clients.find((p) => timingSafeEqual(hash, digest(p.key)));
    if (!project) throw new Failure(401, 'Invalid project credential.');
    return project;
  }

  issue(project: Project, body: Claim) {
    if (
      !body ||
      typeof body.room !== 'string' ||
      !id.test(body.room) ||
      typeof body.subject !== 'string' ||
      !id.test(body.subject) ||
      typeof body.name !== 'string' ||
      !body.name.trim() ||
      body.name.length > 64 ||
      /[\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(body.name) ||
      !['free', 'premium'].includes(body.tier) ||
      Object.keys(body).some((k) => !['room', 'subject', 'tier', 'name'].includes(k))
    )
      throw new Failure(400, 'Invalid participant.');
    if (body.tier === 'premium' && !project.premium) throw new Failure(403, 'Tier unavailable.');
    const now = this.clock(),
      minute = Math.floor(now / 60000);
    let rate = this.rates.get(project.id);
    if (!rate || rate.minute !== minute) this.rates.set(project.id, (rate = { minute, count: 0 }));
    if (++rate.count > Math.max(30, project.capacity * 4))
      throw new Failure(429, 'Please wait before joining again.');
    for (const [code, t] of this.tickets)
      if (t.project === project && t.subject === body.subject && t.room === body.room)
        this.tickets.delete(code);
    const code = random();
    this.tickets.set(code, { ...body, project, expires: now + 45000 });
    return { ticket: code, expiresIn: 45 };
  }

  async join(code: string) {
    const t = this.tickets.get(code);
    this.tickets.delete(code);
    const now = this.clock();
    if (!t || t.expires <= now) throw new Failure(401, 'Link expired. Open a new call from your app.');
    const list = [...this.sessions.values()].filter((s) => s.project === t.project);
    if (list.some((s) => s.room === t.room && s.subject === t.subject))
      throw new Failure(409, 'Already connected. Leave the other call first.');
    if (list.length >= t.project.capacity || list.filter((s) => s.room === t.room).length >= 20)
      throw new Failure(429, 'Call capacity reached.');
    const scope = managed + digest(JSON.stringify([t.project.id, t.room])).toString('hex');
    const identity = random(),
      key = random();
    const s = {
      ...t,
      scope,
      identity,
      lastSeen: now,
      expires: now + 60000,
      checkAt: now + 15000,
      sharing: false,
      busy: false,
      changed: now,
    };
    this.sessions.set(key, s);
    try {
      // The member may have left or changed plan since the app issued the link.
      const allowed = await this.check(t.project, [s]);
      if (allowed[0] !== true) throw new Failure(403, 'Membership changed. Rejoin from your app.');
      const token = await voiceToken(this.config, scope, identity, t.name, now, { camera: t.project.camera });
      return {
        token,
        url: this.config.url,
        session: key,
        project: t.project.name,
        camera: t.project.camera,
        tier: t.tier,
      };
    } catch (e) {
      this.sessions.delete(key);
      throw e;
    }
  }

  private active(key: string) {
    const s = this.sessions.get(key);
    if (!s || s.expires <= this.clock()) throw new Failure(401, 'Call ended. Rejoin from your app.');
    return s;
  }

  async share(key: string, enabled: boolean) {
    const s = this.active(key);
    if (typeof enabled !== 'boolean') throw new Failure(400, 'Choose whether to share.');
    if (s.busy) throw new Failure(409, 'Screen change in progress.');
    if (s.sharing === enabled) return;
    const count = [...this.sessions.values()].filter((p) => p.scope === s.scope && p.sharing).length;
    if (enabled && count >= (s.tier === 'premium' ? s.project.screens : 1))
      throw new Failure(409, 'Another screen is being shared. No slot available on your plan.');
    s.busy = true;
    s.sharing = true;
    s.changed = this.clock();
    try {
      await this.admin.updateParticipant(s.scope, s.identity, {
        permission: {
          canPublish: true,
          canSubscribe: true,
          canPublishData: false,
          canPublishSources: [
            TrackSource.MICROPHONE,
            ...(s.project.camera ? [TrackSource.CAMERA] : []),
            ...(enabled ? [TrackSource.SCREEN_SHARE] : []),
          ],
        },
      });
      s.sharing = enabled;
    } catch (e) {
      // An ambiguous update must not release a slot while its grant is live.
      await this.leave(key);
      throw e;
    } finally {
      s.busy = false;
    }
  }

  async leave(key: string) {
    const s = this.sessions.get(key);
    if (!s) return;
    this.sessions.delete(key);
    await this.admin.removeParticipant(s.scope, s.identity).catch(() => {
      /* reconciled on next sweep */
    });
  }

  private async check(project: Project, rows: Session[]): Promise<boolean[]> {
    const response = await this.request(project.callback, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(4500),
      headers: { authorization: 'Bearer ' + project.callbackKey, 'content-type': 'application/json' },
      body: JSON.stringify({
        members: rows.map((s) => ({ room: s.room, subject: s.subject, tier: s.tier })),
      }),
    });
    if (!response.ok) throw new Failure(503, 'Could not verify membership.');
    const { allowed } = await response.json();
    if (!Array.isArray(allowed) || allowed.length !== rows.length)
      throw new Failure(503, 'Could not verify membership.');
    return allowed;
  }

  private async verify(project: Project, now: number) {
    const rows = [...this.sessions].filter(([, s]) => s.project === project && s.checkAt <= now);
    if (!rows.length) return;
    for (const [, s] of rows) s.checkAt = now + 20000;
    try {
      const allowed = await this.check(
        project,
        rows.map(([, s]) => s),
      );
      await Promise.all(
        rows.map(([key, s], i) => {
          if (allowed[i] !== true) return this.leave(key);
          s.expires = now + 60000;
        }),
      );
    } catch {
      /* a missing callback cannot extend a lease */
    }
  }

  usage(project: Project) {
    const rows = [...this.sessions.values()].filter((s) => s.project === project);
    return {
      participants: rows.length,
      rooms: new Set(rows.map((s) => s.scope)).size,
      screens: rows.filter((s) => s.sharing).length,
      capacity: project.capacity,
    };
  }

  async sweep() {
    if (this.sweeping) return;
    this.sweeping = true;
    try {
      const now = this.clock();
      for (const [k, t] of this.tickets) if (t.expires <= now) this.tickets.delete(k);
      await Promise.all([...this.sessions].map(([k, s]) => (s.expires <= now ? this.leave(k) : undefined)));
      await Promise.all(this.clients.map((p) => this.verify(p, now)));
      const rooms = (await this.admin.listRooms()).filter((r) => r.name.startsWith(managed));

      await Promise.all(
        rooms.map(async (room) => {
          const people = await this.admin.listParticipants(room.name);
          await Promise.all(
            people.map(async (person) => {
              const entry = [...this.sessions].find(
                ([, s]) => s.scope === room.name && s.identity === person.identity,
              );
              if (!entry) return this.admin.removeParticipant(room.name, person.identity);
              const [key, s] = entry;
              s.lastSeen = now;
              if (s.busy) return;
              const screens = person.tracks.filter((t) => t.source === TrackSource.SCREEN_SHARE);
              const [w, h] = s.tier === 'premium' ? [1920, 1080] : [1280, 720];
              const sources = new Set(person.tracks.map((t) => t.source));
              if (
                sources.size !== person.tracks.length ||
                person.tracks.some((t) => {
                  if (t.source === TrackSource.MICROPHONE) return t.type !== TrackType.AUDIO;
                  if (t.source === TrackSource.CAMERA)
                    return (
                      !s.project.camera || t.type !== TrackType.VIDEO || t.width > 1920 || t.height > 1080
                    );
                  return t.source !== TrackSource.SCREEN_SHARE || t.type !== TrackType.VIDEO;
                })
              )
                return this.leave(key);
              if (screens.length > 1 || screens.some((t) => !s.sharing || t.width > w || t.height > h))
                return this.leave(key);
              if (s.sharing && !screens.length && now - s.changed > 15000) await this.share(key, false);
            }),
          );
        }),
      );
      for (const [key, s] of this.sessions) if (now - s.lastSeen > 30000) this.sessions.delete(key);
    } finally {
      this.sweeping = false;
    }
  }
}
