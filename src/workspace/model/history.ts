/**
 * Undo / redo stack for one project's content.
 * Consecutive commits with the same non-null `mergeKey` (e.g. one focus session
 * of one input, one node drag) are merged into a single undo step.
 */
export interface History<T> {
  past: T[];
  present: T;
  future: T[];
  mergeKey: string | null;
}

export const HISTORY_LIMIT = 200;

export function createHistory<T>(present: T): History<T> {
  return { past: [], present, future: [], mergeKey: null };
}

export function commit<T>(h: History<T>, next: T, mergeKey: string | null = null): History<T> {
  if (next === h.present) return h;
  if (mergeKey !== null && mergeKey === h.mergeKey) {
    return { past: h.past, present: next, future: [], mergeKey };
  }
  const past = [...h.past, h.present];
  if (past.length > HISTORY_LIMIT) past.splice(0, past.length - HISTORY_LIMIT);
  return { past, present: next, future: [], mergeKey };
}

export function undo<T>(h: History<T>): History<T> {
  if (h.past.length === 0) return h;
  const present = h.past[h.past.length - 1]!;
  return { past: h.past.slice(0, -1), present, future: [h.present, ...h.future], mergeKey: null };
}

export function redo<T>(h: History<T>): History<T> {
  if (h.future.length === 0) return h;
  const [present, ...future] = h.future;
  return { past: [...h.past, h.present], present: present!, future, mergeKey: null };
}

export const canUndo = <T>(h: History<T>): boolean => h.past.length > 0;
export const canRedo = <T>(h: History<T>): boolean => h.future.length > 0;
