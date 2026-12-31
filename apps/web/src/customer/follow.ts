import type { ViewNews, ViewReply } from '@rackplanner/core';
import { request } from '../api.ts';

/** The server says something at least every 25 seconds. */
const SILENCE_MS = 60_000;
const RETRY_MS = [1000, 3000, 10_000, 30_000];

interface Follower {
  view(view: ViewReply): void;
  live(live: boolean): void;
  /** The drawing does not exist for this person, or not any more. */
  gone(): void;
  failed(): void;
}

/**
 * Keeps a drawing up to date. A message only says which version there is; the page fetches it when it
 * has another one. After every interruption it starts with fetching, so nothing is missed.
 */
export function followView(path: string, on: Follower): () => void {
  let version: string | null = null;
  let source: EventSource | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let failures = 0;
  /** Raised at every start and stop, so late answers of an earlier attempt are ignored. */
  let run = 0;
  let fetching = false;
  let behind = false;

  const halt = () => {
    run++;
    source?.close();
    source = null;
    clearTimeout(timer);
  };
  const interrupted = () => {
    halt();
    on.live(false);
    const wait = RETRY_MS[Math.min(failures++, RETRY_MS.length - 1)] ?? 0;
    timer = setTimeout(() => void start(), wait);
  };
  const gone = () => {
    halt();
    on.gone();
  };
  const watch = () => {
    clearTimeout(timer);
    timer = setTimeout(interrupted, SILENCE_MS);
  };

  /** False when there is nothing to go on with. */
  const load = async (mine: number): Promise<boolean> => {
    const result = await request<ViewReply>('GET', path);
    if (mine !== run) return false;
    if (result.ok) {
      if (result.data.version !== version) on.view(result.data);
      version = result.data.version;
      return true;
    }
    const status = result.failure.error === 'other' ? result.failure.status : 0;
    if (status === 404) gone();
    else {
      if (version === null) on.failed();
      interrupted();
    }
    return false;
  };
  const refresh = async (mine: number) => {
    behind = true;
    if (fetching) return;
    fetching = true;
    while (behind) {
      behind = false;
      if (!(await load(mine))) return;
    }
    fetching = false;
  };

  const start = async () => {
    halt();
    fetching = false;
    const mine = run;
    if (!(await load(mine)) || document.hidden) return;
    source = new EventSource(`/api${path}/live`);
    watch();
    source.onmessage = ({ data }) => {
      if (mine !== run) return;
      failures = 0;
      on.live(true);
      watch();
      const news = JSON.parse(data) as ViewNews;
      if (news.version === null) gone();
      else if (news.version !== version) void refresh(mine);
    };
    source.onerror = () => {
      if (mine === run) interrupted();
    };
  };

  // A page nobody looks at does not need a connection. It catches up as soon as it is in view again.
  const onVisible = () => {
    if (document.hidden) halt();
    else void start();
  };
  const onOnline = () => void start();
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('online', onOnline);
  void start();
  return () => {
    halt();
    document.removeEventListener('visibilitychange', onVisible);
    window.removeEventListener('online', onOnline);
  };
}
