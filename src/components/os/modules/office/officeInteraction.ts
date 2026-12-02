import type { Actor, DeskFacing, Point } from './officeSimulation';
import type { CharacterPose } from './officeCharacter';
import type { Recreation } from '@/lib/office/recreation';
import { COMMONS } from './officeCommons';

export interface InteractionPose { pose: CharacterPose; facing?: DeskFacing; frame: number }
const face = (from: Point, to: Point): DeskFacing => Math.abs(to.x-from.x)>Math.abs(to.y-from.y)
    ? to.x<from.x?'west':'east' : to.y<from.y?'north':'south';

/** Shared timestamps drive turn-taking. No new timers, model calls or per-frame writes. */
export function officeInteraction(actor: Actor, actors: Actor[], time: number, rec?: Recreation): InteractionPose | null {
    if (!actor.arrived) return null;
    if (actor.destination.amenity === 'pool') {
        const players = actors.filter(a=>a.arrived&&a.destination.amenity==='pool').sort((a,b)=>a.id.localeCompare(b.id));
        const shot = rec?.pool.lastShot, elapsed = shot ? time-shot.at/1000 : Infinity;
        const rolling = Boolean(shot && elapsed >= 0 && elapsed < shot.duration);
        const shooter = rolling ? shot?.playerId : players[(rec?.pool.shots??0)%players.length]?.id;
        const facing = face(actor.point, COMMONS.pool.point);
        if (actor.id !== shooter || (rolling && elapsed > .9)) return { pose:'idle', facing, frame:0 };
        return { pose:'pool', facing, frame:rolling ? elapsed<.25?2:3 : Math.floor(time*2)%2 };
    }
    if (actor.destination.collaboration) {
        const group = actors.filter(a=>a.arrived&&a.destination.collaboration && (
            actor.destination.amenity === 'conference'
                ? a.destination.amenity==='conference' && a.destination.companyId===actor.destination.companyId && a.destination.label===actor.destination.label
                : a.destination.amenity!=='conference' && a.destination.companyId===actor.destination.companyId && Math.hypot(a.point.x-actor.point.x,a.point.y-actor.point.y)<150
        )).sort((a,b)=>a.id.localeCompare(b.id));
        if (group.length < 2) return null;
        const speaker=group[Math.floor(time/4)%group.length];
        const other=speaker.id===actor.id?group.find(a=>a.id!==actor.id)!:speaker;
        const seated=actor.destination.pose==='seated';
        const speaking=speaker.id===actor.id;
        return { pose:seated?(speaking?'talk-seated':'listen-seated'):(speaking?'discuss':'read'),
            facing:face(actor.point,other.point), frame:speaking?Math.floor(time*3)%2:0 };
    }
    if (actor.destination.amenity==='coffee'||actor.destination.amenity==='water') {
        const peers=actors.filter(a=>a.arrived&&a.destination.amenity===actor.destination.amenity&&a.id!==actor.id);
        const phase=Math.floor(time)%8;
        return {pose:phase<4?'coffee':peers.length?'discuss':'idle',facing:peers.length&&phase>=4?face(actor.point,peers[0].point):'north',frame:Math.floor(time*2)%2};
    }
    return null;
}
