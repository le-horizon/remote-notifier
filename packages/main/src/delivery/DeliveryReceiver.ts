import { randomUUID } from 'crypto';

import {
  DELIVERY_LEASE_MS,
  DELIVERY_PROTOCOL,
  DeliveryAck,
  DeliveryHandshake,
  DeliveryHandshakeRequest,
  DeliveryRequest,
  validQueuedNotification,
} from 'remote-notifier-shared';

interface ReceiptStore {
  get<T>(key: string, fallback: T): T;
  update(key: string, value: unknown): Thenable<void> | Promise<void>;
}

// Receipt means accepted by this UI presenter, not proof that the OS displayed
// a banner. Persist after presenting: a crash in that gap may duplicate an alert,
// but cannot silently discard a notification before it was attempted.
export class DeliveryReceiver {
  readonly sessionId = randomUUID();
  private leases = new Map<string, { expiry: number; challenge: string }>();
  private receipts: Record<string, number>;
  private paused: boolean;
  private sequence: Promise<unknown> = Promise.resolve();

  constructor(
    readonly routeId: string,
    private readonly store: ReceiptStore,
    private readonly present: (
      payload: DeliveryRequest['notification']['payload'],
    ) => Promise<boolean>,
    private readonly now = Date.now,
  ) {
    this.receipts = store.get<Record<string, number>>('delivery.receipts', {});
    this.paused = store.get<boolean>('delivery.paused', false);
  }

  async setPaused(paused: boolean): Promise<void> {
    this.paused = paused;
    this.leases.clear();
    await this.store.update('delivery.paused', paused);
  }

  handshake(request: DeliveryHandshakeRequest): DeliveryHandshake | undefined {
    if (
      this.paused ||
      request?.protocol !== DELIVERY_PROTOCOL ||
      request.routeId !== this.routeId ||
      typeof request.challenge !== 'string' ||
      request.challenge.length > 100
    )
      return undefined;
    for (const [key, value] of this.leases) if (value.expiry <= this.now()) this.leases.delete(key);
    const lease = randomUUID();
    this.leases.set(lease, {
      expiry: this.now() + DELIVERY_LEASE_MS,
      challenge: request.challenge,
    });
    return { ...request, sessionId: this.sessionId, lease };
  }

  deliver(request: DeliveryRequest): Promise<DeliveryAck | undefined> {
    const task = this.sequence.then(() => this.receive(request));
    this.sequence = task.catch(() => {});
    return task;
  }

  private async receive(request: DeliveryRequest): Promise<DeliveryAck | undefined> {
    const lease = this.leases.get(request?.lease);
    if (
      this.paused ||
      request?.protocol !== DELIVERY_PROTOCOL ||
      request.routeId !== this.routeId ||
      request.sessionId !== this.sessionId ||
      !validQueuedNotification(request.notification) ||
      !lease ||
      lease.expiry <= this.now() ||
      lease.challenge !== request.challenge
    )
      return undefined;
    const { id, payload } = request.notification;
    const ack = (state: DeliveryAck['state']): DeliveryAck => ({
      protocol: DELIVERY_PROTOCOL,
      id,
      sessionId: this.sessionId,
      challenge: request.challenge,
      state,
    });
    for (const [key, when] of Object.entries(this.receipts)) {
      // Cover the largest configurable Router retention, including a lost ack
      // retried after the default 24-hour queue retention was increased.
      if (this.now() - when > 7 * 24 * 60 * 60 * 1000) delete this.receipts[key];
    }
    if (this.receipts[id]) return ack('duplicate');
    // Queue age is enforced on the execution host. Its wall clock may differ
    // from this desktop's clock; leases are checked only on the issuing UI.
    if (!(await this.present(payload))) return ack('retry');
    this.receipts[id] = this.now();
    await this.store.update('delivery.receipts', this.receipts);
    return ack('accepted');
  }
}
