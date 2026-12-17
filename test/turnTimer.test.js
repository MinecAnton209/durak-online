import { describe, it, expect, afterEach } from 'vitest';
import { startTurnTimer, stopTurnTimer } from '../services/gameService.js';

const makeGame = () => ({
    settings: { turnDuration: 60 },
    turn: 'p1',
    winner: null,
    table: [],
    players: {},
    status: 'in_progress',
    turnDeadline: null,
    turnTimer: null,
});

let game = null;

afterEach(() => {
    if (game) stopTurnTimer(game);
    game = null;
});

describe('turn timer', () => {
    it('keeps the deadline across repeated broadcasts for the same turn', () => {
        game = makeGame();
        startTurnTimer(game);
        const first = game.turnDeadline;
        expect(first).toBeGreaterThan(Date.now());

        startTurnTimer(game);
        expect(game.turnDeadline).toBe(first);
    });

    it('arms a fresh deadline when the turn passes to another player', () => {
        game = makeGame();
        startTurnTimer(game);
        const first = game.turnDeadline;

        game.turn = 'p2';
        startTurnTimer(game);
        expect(game.turnTimerFor).toBe('p2');
        expect(game.turnDeadline).toBeGreaterThanOrEqual(first);
    });

    it('does not run a timer when turn duration is unlimited', () => {
        game = makeGame();
        game.settings.turnDuration = 0;
        startTurnTimer(game);
        expect(game.turnDeadline).toBeNull();
    });
});
