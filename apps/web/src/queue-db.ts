import type { Command } from '@rackplanner/schema';

/**
 * Changes that the server has not confirmed yet, kept in the browser so they survive a reload or a
 * lost connection. Nothing else of a customer is stored here.
 */
export interface StoredQueue {
  customerId: string;
  drawingId: string;
  /** Changes are only sent on behalf of the person who made them. */
  userId: string;
  commands: Command[];
}

const NAME = 'rackplanner';
const STORE = 'queues';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'drawingId' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function run<T>(mode: IDBTransactionMode, act: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE, mode);
      const request = act(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
}

export const loadQueue = (drawingId: string) =>
  run<StoredQueue | undefined>('readonly', (store) => store.get(drawingId));
export const allQueues = () => run<StoredQueue[]>('readonly', (store) => store.getAll());
export const saveQueue = (queue: StoredQueue) =>
  queue.commands.length > 0
    ? run('readwrite', (store) => store.put(queue))
    : run('readwrite', (store) => store.delete(queue.drawingId));
export const clearQueues = () => run('readwrite', (store) => store.clear());
