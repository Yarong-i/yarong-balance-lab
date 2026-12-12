/** Runs simulation jobs in a worker channel whenever `key` changes; newer runs supersede older ones. */
import { useEffect, useRef, useState } from 'react';
import { SimChannel, SupersededError, type SimBatch, type SimJob } from '../workers/simClient.ts';

export type SimState =
  | { status: 'idle'; batch: null; error: null; key: string | null }
  | { status: 'running'; batch: SimBatch | null; error: null; key: string | null }
  | { status: 'done'; batch: SimBatch; error: null; key: string }
  | { status: 'error'; batch: null; error: string; key: string };

/**
 * @param key   identity of the job set (canonical content); null = do not run
 * @param jobs  built lazily so callers can skip work when the key is unchanged
 * @param delay debounce (ms) to let typing settle
 */
export function useSimBatch(key: string | null, jobs: () => SimJob[], delay = 150): SimState & { rerun: () => void } {
  const channel = useRef<SimChannel | null>(null);
  const [state, setState] = useState<SimState>({ status: 'idle', batch: null, error: null, key: null });
  const [nonce, setNonce] = useState(0);
  const jobsRef = useRef(jobs);
  jobsRef.current = jobs;

  useEffect(() => {
    channel.current = new SimChannel();
    return () => {
      channel.current?.dispose();
      channel.current = null;
    };
  }, []);

  useEffect(() => {
    if (key === null) {
      setState({ status: 'idle', batch: null, error: null, key: null });
      return;
    }
    let alive = true;
    setState((s) => ({ status: 'running', batch: s.batch, error: null, key: s.key }));
    const timer = setTimeout(() => {
      const ch = (channel.current ??= new SimChannel());
      let list: SimJob[];
      try {
        list = jobsRef.current();
      } catch (e) {
        setState({ status: 'error', batch: null, error: e instanceof Error ? e.message : String(e), key });
        return;
      }
      ch.run(list).then(
        (batch) => {
          if (alive) setState({ status: 'done', batch, error: null, key });
        },
        (e: unknown) => {
          if (!alive || e instanceof SupersededError) return;
          setState({ status: 'error', batch: null, error: e instanceof Error ? e.message : String(e), key });
        },
      );
    }, delay);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [key, nonce, delay]);

  return { ...state, rerun: () => setNonce((n) => n + 1) };
}
