// services/syncActivity.ts
//
// One shared record of which datasets are being downloaded into this device's
// storage right now, so a single indicator (components/common/SyncProgressPill)
// can say "Saving data to this device · 3 of 8 · Products, Inventory".
//
// A sync context calls `beginSync('Products')` when it starts pulling and calls
// the returned `end()` when the data is stored (or the attempt failed). `end` is
// safe to call more than once, and every task ends by itself after
// MAX_TASK_MS so a lost callback (socket that never answers) can't leave the
// indicator stuck. Calls for a label that is already loading share one row.
//
// Only the first load after sign-in and manual refreshes are reported; the quiet
// background polls are not, so the indicator doesn't flash every few minutes.

import { useEffect, useRef, useSyncExternalStore } from 'react';

export interface SyncTask {
    label: string;
    /** Open begin() calls for this label; the task is done when it reaches 0. */
    pending: number;
    done: boolean;
}

export interface SyncSnapshot {
    tasks: readonly SyncTask[];
    total: number;
    done: number;
    /** Labels still loading, in the order they started. */
    activeLabels: readonly string[];
    isActive: boolean;
}

const MAX_TASK_MS = 45_000;
/** Tasks that start within this long of the batch finishing join the same count. */
const BATCH_GRACE_MS = 1_500;

const EMPTY: SyncSnapshot = { tasks: [], total: 0, done: 0, activeLabels: [], isActive: false };

let tasks: SyncTask[] = [];
let snapshot: SyncSnapshot = EMPTY;
let lastFinishedAt = 0;
const listeners = new Set<() => void>();

function emit() {
    const active = tasks.filter((t) => !t.done);
    snapshot = {
        tasks: tasks.map((t) => ({ ...t })),
        total: tasks.length,
        done: tasks.length - active.length,
        activeLabels: active.map((t) => t.label),
        isActive: active.length > 0,
    };
    listeners.forEach((l) => l());
}

/** Marks `label` as loading. Returns `end()`, which marks it stored. */
export function beginSync(label: string): () => void {
    const batchFinished = tasks.length > 0 && tasks.every((t) => t.done);
    if (batchFinished && Date.now() - lastFinishedAt > BATCH_GRACE_MS) {
        tasks = []; // a new round of loading: start the count again
    }

    let task = tasks.find((t) => t.label === label);
    if (!task) {
        task = { label, pending: 0, done: false };
        tasks = [...tasks, task];
    }
    task.pending += 1;
    task.done = false;
    emit();

    let ended = false;
    const timer = setTimeout(() => end(), MAX_TASK_MS);
    const owned = task;
    function end() {
        if (ended) return;
        ended = true;
        clearTimeout(timer);
        owned.pending = Math.max(0, owned.pending - 1);
        if (owned.pending === 0) owned.done = true;
        if (tasks.every((t) => t.done)) lastFinishedAt = Date.now();
        emit();
    }
    return end;
}

/**
 * Runs `fn` while `label` shows as loading. Pass `when = false` when the sync
 * would return straight away (no login, offline) so it isn't counted.
 */
export async function trackSync<T>(label: string, fn: () => Promise<T>, when = true): Promise<T> {
    if (!when) return fn();
    const end = beginSync(label);
    try {
        return await fn();
    } finally {
        end();
    }
}

/**
 * For loads that finish in a callback (a socket's first snapshot): `start()`
 * when the load begins, `finish()` once the data is stored or the socket gave
 * up. Both are stable, so socket handlers can call them without re-binding;
 * unmounting finishes any open load.
 */
export function useSyncLoad(label: string): { start: () => void; finish: () => void } {
    const endRef = useRef<(() => void) | null>(null);
    const api = useRef({
        start: () => {
            endRef.current?.();
            endRef.current = beginSync(label);
        },
        finish: () => {
            endRef.current?.();
            endRef.current = null;
        },
    }).current;
    useEffect(() => api.finish, [api]);
    return api;
}

export function subscribeSyncActivity(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

export function getSyncSnapshot(): SyncSnapshot {
    return snapshot;
}

export function useSyncActivity(): SyncSnapshot {
    return useSyncExternalStore(subscribeSyncActivity, getSyncSnapshot, getSyncSnapshot);
}
