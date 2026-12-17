interface ReconnectPlayer {
    dbId?: unknown;
    isGuest?: boolean;
    deviceId?: string;
    disconnected?: boolean;
}

interface ReconnectUser {
    id: string | number;
}

/**
 * Picks the player entry a freshly connected socket should take over.
 * The current socket is never a candidate: a second reconnect attempt after a
 * successful one must not match (and later delete) the player it already moved.
 */
export function findReconnectCandidate(
    players: Record<string, ReconnectPlayer>,
    socketId: string,
    sessionUser?: ReconnectUser | null,
    deviceId?: string,
): string | null {
    for (const [candidateId, player] of Object.entries(players)) {
        if (candidateId === socketId || !player.disconnected) continue;
        if (sessionUser && String(player.dbId) === String(sessionUser.id)) return candidateId;
        if (!sessionUser && player.isGuest && player.deviceId === deviceId) return candidateId;
    }

    // A refreshed page can connect before the old socket is marked disconnected.
    if (sessionUser) {
        for (const [candidateId, player] of Object.entries(players)) {
            if (candidateId !== socketId && String(player.dbId) === String(sessionUser.id)) return candidateId;
        }
    }

    return null;
}
