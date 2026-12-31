import { EventEmitter } from 'node:events';

interface EventMap {
  /** Something in the dossier of this customer changed. */
  changed: [customerId: string];
  /** The rights or a session of this account changed; open connections have to check whether they may stay. */
  revoked: [userId: string];
}

/** In-process messages between the routes. One container, one process, so nothing more is needed. */
export class Events extends EventEmitter<EventMap> {
  constructor() {
    super();
    // One listener per open live view.
    this.setMaxListeners(0);
  }
}
