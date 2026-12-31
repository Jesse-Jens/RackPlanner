import type { ViewReply } from '@rackplanner/core';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { followView } from '../src/customer/follow.ts';

/** Stands in for the connection a browser keeps open. */
class Stream {
  static open: Stream[] = [];
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  url: string;
  constructor(url: string) {
    this.url = url;
    Stream.open.push(this);
  }
  close() {
    Stream.open = Stream.open.filter((s) => s !== this);
  }
}

let version = '1';
let status = 200;
let hidden = false;
const listeners = new Map<string, () => void>();
const fetched = vi.fn();
const log: string[] = [];
let stop = () => {};

const say = (news: string | null) => Stream.open[0]?.onmessage?.({ data: JSON.stringify({ version: news }) });
/** Lets everything that waits for an answer go on. */
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(async () => {
  vi.useFakeTimers();
  version = '1';
  status = 200;
  hidden = false;
  Stream.open = [];
  log.length = 0;
  fetched.mockReset();
  const target = {
    addEventListener: (name: string, fn: () => void) => listeners.set(name, fn),
    removeEventListener: (name: string) => listeners.delete(name),
  };
  vi.stubGlobal('window', target);
  vi.stubGlobal('document', {
    ...target,
    get hidden() {
      return hidden;
    },
  });
  vi.stubGlobal('EventSource', Stream);
  vi.stubGlobal('fetch', async (url: string) => {
    fetched(url);
    if (status === 0) throw new TypeError('offline');
    const body = status === 200 ? { version } : { error: 'not_found' };
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  });
  stop = followView('/view/a', {
    view: (view: ViewReply) => log.push(view.version),
    live: (live) => log.push(live ? 'live' : 'interrupted'),
    gone: () => log.push('gone'),
    failed: () => log.push('failed'),
  });
  await settle();
});

afterEach(() => {
  stop();
  expect(Stream.open).toEqual([]);
  expect(listeners.size).toBe(0);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test('fetches only when there is another version', async () => {
  expect(Stream.open.map((s) => s.url)).toEqual(['/api/view/a/live']);
  say('1');
  await settle();
  expect(log).toEqual(['1', 'live']);
  expect(fetched).toHaveBeenCalledTimes(1);

  // Two changes right after each other: the page ends with the last one.
  version = '2';
  say('2');
  version = '3';
  say('3');
  await settle();
  expect(log.at(-1)).toBe('3');
});

test('catches up after a lost connection', async () => {
  say('1');
  version = '2';
  Stream.open[0]?.onerror?.();
  expect(log.at(-1)).toBe('interrupted');
  expect(Stream.open).toEqual([]);
  await vi.advanceTimersByTimeAsync(1000);
  expect(log.at(-1)).toBe('2');
  say('2');
  expect(log.at(-1)).toBe('live');
});

test('notices a connection that has gone silent', async () => {
  say('1');
  await vi.advanceTimersByTimeAsync(59_000);
  expect(log.at(-1)).toBe('live');
  await vi.advanceTimersByTimeAsync(1000);
  expect(log.at(-1)).toBe('interrupted');
  await vi.advanceTimersByTimeAsync(1000);
  expect(Stream.open).toHaveLength(1);
});

test('waits longer after every failure and keeps what is on the screen', async () => {
  status = 0;
  Stream.open[0]?.onerror?.();
  await vi.advanceTimersByTimeAsync(1000 + 3000 + 10_000);
  expect(fetched).toHaveBeenCalledTimes(4);
  await vi.advanceTimersByTimeAsync(29_000);
  expect(fetched).toHaveBeenCalledTimes(4);
  expect(log).not.toContain('failed');
  // The browser says the network is back, so there is no reason to wait.
  status = 200;
  version = '2';
  listeners.get('online')?.();
  await settle();
  expect(log.at(-1)).toBe('2');
});

test('closes the connection while nobody looks', async () => {
  hidden = true;
  listeners.get('visibilitychange')?.();
  expect(Stream.open).toEqual([]);
  version = '2';
  hidden = false;
  listeners.get('visibilitychange')?.();
  await settle();
  expect(log.at(-1)).toBe('2');
  expect(Stream.open).toHaveLength(1);
});

test('stops when the drawing is not there any more', async () => {
  say(null);
  expect(log.at(-1)).toBe('gone');
  expect(Stream.open).toEqual([]);
  await vi.advanceTimersByTimeAsync(120_000);
  expect(fetched).toHaveBeenCalledTimes(1);
});
