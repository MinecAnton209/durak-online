import { describe, it, expect } from 'vitest';
import { findReconnectCandidate } from '../utils/reconnect.js';

const NEW_SOCKET = 'socket-new';
const USER = { id: 42 };

describe('findReconnectCandidate', () => {
    it('finds a disconnected player by dbId for authenticated users', () => {
        const players = {
            'socket-old': { dbId: 42, disconnected: true },
            'socket-other': { dbId: 7, disconnected: true },
        };
        expect(findReconnectCandidate(players, NEW_SOCKET, USER, 'device-a')).toBe('socket-old');
    });

    it('compares dbId across string and number types', () => {
        const players = { 'socket-old': { dbId: '42', disconnected: true } };
        expect(findReconnectCandidate(players, NEW_SOCKET, USER, 'device-a')).toBe('socket-old');
    });

    it('finds a disconnected guest by deviceId', () => {
        const players = {
            'socket-old': { isGuest: true, deviceId: 'device-a', disconnected: true },
            'socket-other': { isGuest: true, deviceId: 'device-b', disconnected: true },
        };
        expect(findReconnectCandidate(players, NEW_SOCKET, null, 'device-a')).toBe('socket-old');
    });

    it('ignores guest deviceId matches when the user is authenticated', () => {
        const players = { 'socket-old': { isGuest: true, deviceId: 'device-a', disconnected: true } };
        expect(findReconnectCandidate(players, NEW_SOCKET, USER, 'device-a')).toBeNull();
    });

    it('falls back to a still-connected player with the same dbId', () => {
        const players = {
            'socket-old': { dbId: 42, disconnected: false },
            'socket-other': { dbId: 7, disconnected: false },
        };
        expect(findReconnectCandidate(players, NEW_SOCKET, USER, 'device-a')).toBe('socket-old');
    });

    it('prefers a disconnected entry over the connected fallback', () => {
        const players = {
            'socket-connected': { dbId: 42, disconnected: false },
            'socket-stale': { dbId: 42, disconnected: true },
        };
        expect(findReconnectCandidate(players, NEW_SOCKET, USER, 'device-a')).toBe('socket-stale');
    });

    it('never returns the current socket', () => {
        const players = { [NEW_SOCKET]: { dbId: 42, disconnected: false } };
        expect(findReconnectCandidate(players, NEW_SOCKET, USER, 'device-a')).toBeNull();
    });

    it('cannot match the moved player again after a successful reconnect', () => {
        const players = { 'socket-old': { dbId: 42, disconnected: true } };
        const first = findReconnectCandidate(players, NEW_SOCKET, USER, 'device-a');
        expect(first).toBe('socket-old');

        // What the handler does on success: move the entry to the new socket.
        players[NEW_SOCKET] = { ...players[first], disconnected: false };
        delete players[first];

        expect(findReconnectCandidate(players, NEW_SOCKET, USER, 'device-a')).toBeNull();
    });

    it('returns null when nothing matches', () => {
        expect(findReconnectCandidate({}, NEW_SOCKET, USER, 'device-a')).toBeNull();
        expect(findReconnectCandidate({ 'socket-x': { dbId: 7 } }, NEW_SOCKET, null, 'device-a')).toBeNull();
    });
});
