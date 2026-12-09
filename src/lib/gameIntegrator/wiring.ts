import { evidenceLine, factValue, factValues, type Fact } from './facts';
import type { IntegrationSystem, StepEntry } from './types';

/**
 * Settled facts → the site's `integrations` block and a status per system.
 * Rules, matching PlayBound's Connect model:
 * - LAN-only play goes over virtual LAN; player-hosted online play is direct IP;
 *   official-server-only games are "official" and get no Party.
 * - Local or hotseat play is offered online through Connect couch streaming.
 * - A game that ships a dedicated server is recorded with its ports and a
 *   pending note; PlayBound hosts it once a server recipe exists.
 * - A Steam app id gives a live player counter.
 */
export interface Wiring {
  integrations: Record<string, unknown>;
  steps: Partial<Record<IntegrationSystem, StepEntry>>;
  /** Plain-language list of what PlayBound adds for this game, for the editorial writer. */
  features: string[];
}

export function wireGame(facts: Fact[], game: Record<string, unknown>): Wiring {
  const integrations: Record<string, unknown> = {};
  const steps: Wiring['steps'] = {};
  const features: string[] = [];
  const modeFacts = factValues(facts, 'multiplayer.modes');
  const modes = new Set(modeFacts.flatMap((f) => f.value));
  const multiplayerKnown = modes.size > 0;
  const singleOnly = multiplayerKnown && [...modes].every((m) => m === 'none');
  const online = modes.has('online');
  const lan = modes.has('lan');
  const couch = modes.has('local') || modes.has('hotseat');
  const hostPort = factValue(facts, 'multiplayer.port');
  const hostProtocol = factValue(facts, 'multiplayer.protocol');
  const serverAvailable = factValue(facts, 'dedicatedServer.available');
  const serverPort = factValue(facts, 'dedicatedServer.port');
  const serverPortEnd = factValue(facts, 'dedicatedServer.portEnd');
  const serverProtocol = factValue(facts, 'dedicatedServer.protocol');
  const savedWorlds = factValue(facts, 'dedicatedServer.savedWorlds');
  const modeEvidence = evidenceLine(modeFacts);

  if (!multiplayerKnown) {
    for (const s of ['multiplayer', 'party', 'lan', 'couch', 'dedicatedServer'] as const) {
      steps[s] = { status: 'todo', detail: 'No source confirmed how this game is played together' };
    }
  } else if (singleOnly) {
    for (const s of ['multiplayer', 'party', 'lan', 'couch', 'dedicatedServer', 'playerCounter'] as const) {
      steps[s] = { status: 'na', detail: 'Single-player only', evidence: modeEvidence };
    }
  } else {
    let adapterType: string | null = null;
    if (lan && !online) adapterType = 'virtual-lan';
    else if (online && hostPort) adapterType = 'direct-ip';
    else if (lan) adapterType = 'virtual-lan';
    else if (online) adapterType = 'official';
    if (adapterType) {
      const multiplayer: Record<string, unknown> = { adapterType, notes: `Wired by the Game integrator from ${modeEvidence}`.slice(0, 2000) };
      if (adapterType === 'virtual-lan') multiplayer.virtualLan = { requiresBroadcast: true, ...(hostPort ? { hostPort: hostPort.value } : {}) };
      if (adapterType === 'direct-ip') multiplayer.host = { port: hostPort!.value, ...(hostProtocol ? { protocol: hostProtocol.value } : {}) };
      if (adapterType === 'official') multiplayer.tier = 'tier3_official';
      integrations.multiplayer = multiplayer;
      steps.multiplayer = { status: 'live', detail: `${adapterType} (${[...modes].filter((m) => m !== 'none').join(', ')})`, evidence: modeEvidence };
      if (adapterType === 'official') {
        integrations.party = { enabled: false };
        steps.party = { status: 'na', detail: 'Official servers only; nothing for a Party to host' };
      } else {
        integrations.party = { enabled: true };
        steps.party = { status: 'live', detail: 'Party can start and join this game over Connect' };
        features.push(adapterType === 'virtual-lan' ? 'LAN play over the internet through PlayBound Connect' : 'Host and join friends through PlayBound Connect, no port forwarding');
        features.push('Start a Party and launch together');
      }
    } else {
      steps.multiplayer = { status: 'todo', detail: 'Multiplayer modes found but not how players connect', evidence: modeEvidence };
    }
    steps.lan = lan
      ? { status: 'live', detail: 'LAN play, carried over Connect virtual LAN', evidence: modeEvidence }
      : { status: 'na', detail: 'No LAN mode' };
    if (couch) {
      integrations.couch = { mode: 'online' };
      steps.couch = { status: 'live', detail: 'Local/hotseat play offered online through Connect couch streaming', evidence: modeEvidence };
      features.push('Couch and hotseat play online through Connect couch streaming');
    } else {
      steps.couch = { status: 'na', detail: 'No local or hotseat mode' };
    }
    if (serverAvailable?.value === true && serverPort) {
      const end = serverPortEnd && serverPortEnd.value >= serverPort.value ? serverPortEnd.value : serverPort.value;
      integrations.dedicatedServer = { port: serverPort.value, portEnd: end, protocol: serverProtocol?.value ?? 'udp', ...(savedWorlds ? { savedWorlds: savedWorlds.value } : {}) };
      integrations.dedicatedServerPending = 'Server recipe not built yet; the Game integrator recorded the ports';
      steps.dedicatedServer = { status: 'todo', detail: `Ships a dedicated server (${serverProtocol?.value ?? 'udp'} ${serverPort.value}${end !== serverPort.value ? `-${end}` : ''}); server recipe still to build`, evidence: evidenceLine([serverAvailable, serverPort]) };
    } else if (serverAvailable?.value === false) {
      steps.dedicatedServer = { status: 'na', detail: 'No dedicated server', evidence: evidenceLine([serverAvailable]) };
    } else {
      steps.dedicatedServer = { status: 'todo', detail: serverAvailable ? 'Dedicated server exists; ports not confirmed' : 'No source confirmed a dedicated server' };
    }
  }

  const appId = Number(game.steamAppId);
  if (!singleOnly && Number.isInteger(appId) && appId > 0) {
    integrations.playerCounter = { provider: 'steam-concurrent', appId };
    steps.playerCounter = { status: 'live', detail: `Steam concurrent players (app ${appId})` };
    features.push('Live player counts on the game page');
  } else if (!singleOnly) {
    steps.playerCounter = { status: 'todo', detail: 'No public player count source' };
  }

  const saves = factValues(facts, 'cloudSaves.path');
  steps.cloudSaves = saves.length
    ? { status: 'unverified', detail: `Researched save path${saves.length > 1 ? 's' : ''}: ${saves.map((s) => `${s.value.platform} ${s.value.path}`).join('; ')}. Needs a save-and-restore check before fixes.saves.`.slice(0, 500), evidence: evidenceLine(saves) }
    : { status: 'todo', detail: 'No source gave a save location' };

  return { integrations, steps, features };
}
