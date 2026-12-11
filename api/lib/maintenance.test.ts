import { afterEach, expect, it, vi } from 'vitest';
import { beginRestore, endRestore, isRestoring, trackActivity, waitForOtherActivity } from './maintenance';
afterEach(() => {endRestore(); vi.useRealTimers();});
it('prevents concurrent restores', () => {beginRestore(); expect(isRestoring()).toBe(true); expect(() => beginRestore()).toThrow(); endRestore(); expect(isRestoring()).toBe(false);});
it('waits for in-flight work and counts completion only once', async () => {
 vi.useFakeTimers(); const own = trackActivity(); const other = trackActivity();
 let finished = false; const waiting = waitForOtherActivity().then(() => {finished = true;});
 await vi.advanceTimersByTimeAsync(50); expect(finished).toBe(false);
 other(); other(); await vi.advanceTimersByTimeAsync(50); await waiting; expect(finished).toBe(true); own();
});
