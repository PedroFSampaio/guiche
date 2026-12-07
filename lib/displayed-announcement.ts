import type { Announcement } from './queue.ts';
// Only displayed announcements participate; queued calls must wait their turn.
export function lastDisplayedAnnouncement(announcements: Announcement[], local: Announcement | null, day?: string): Announcement | null {
    let latest: Announcement | null = null;
    for (const a of announcements) {
        if (a.started === undefined || (day && a.day !== day)) continue;
        if (!latest || a.started > latest.started! || (a.started === latest.started && a.created > latest.created)) latest = a;
    }
    if (local?.started !== undefined && (!day || local.day === day) && (!latest || local.started > latest.started! || (local.started === latest.started && local.created > latest.created))) latest = local;
    return latest;
}
