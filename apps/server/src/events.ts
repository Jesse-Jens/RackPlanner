import { EventEmitter } from 'node:events';

interface EventMap {
  /** Something in the dossier of this customer changed. */
  changed: [customerId: string];
  /** These accounts lost access or got different rights; open connections have to close. */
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
