import { useCallback, useState } from 'react';

interface History<T> {
  past: T[];
  now: T;
  future: T[];
  /** What the last change was about, and when; more of the same becomes one step. */
  tag: string | null;
  at: number;
}

const SAME_STEP_MS = 900;
const STEPS = 100;

/** Undo and redo for one document that is not saved yet. */
export function useHistory<T>(initial: T) {
  const [state, setState] = useState<History<T>>({ past: [], now: initial, future: [], tag: null, at: 0 });
  /** Changes with the same tag in quick succession, such as typing a name, are undone together. */
  const change = useCallback((next: (now: T) => T, tag: string | null = null) => {
    const at = Date.now();
    setState((s) => {
      const now = next(s.now);
      if (now === s.now) return s;
      const same = tag !== null && tag === s.tag && at - s.at < SAME_STEP_MS;
      return { past: same ? s.past : [...s.past, s.now].slice(-STEPS), now, future: [], tag, at };
    });
  }, []);
  const undo = useCallback(
    () =>
      setState((s) => {
        const now = s.past.at(-1);
        if (now === undefined) return s;
        return { past: s.past.slice(0, -1), now, future: [s.now, ...s.future], tag: null, at: 0 };
      }),
    [],
  );
  const redo = useCallback(
    () =>
      setState((s) => {
        const [now, ...future] = s.future;
        if (now === undefined) return s;
        return { past: [...s.past, s.now], now, future, tag: null, at: 0 };
      }),
    [],
  );
  const { past, now, future } = state;
  return { now, change, undo, redo, canUndo: past.length > 0, canRedo: future.length > 0 };
}
