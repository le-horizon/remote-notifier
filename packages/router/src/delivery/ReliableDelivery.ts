import { randomUUID } from 'crypto';

import {
  COMMAND_DELIVER_NOTIFICATION,
  COMMAND_DELIVERY_HANDSHAKE,
  DELIVERY_PROTOCOL,
  DeliveryAck,
  DeliveryHandshake,
  NotificationPayload,
  NotificationPresenter,
} from 'remote-notifier-shared';

import { Outbox } from './Outbox';

type Execute = <T>(command: string, argument: unknown) => Thenable<T> | Promise<T>;

export class ReliableDelivery implements NotificationPresenter {
  readonly deliveryState = 'queued' as const;
  private timer?: ReturnType<typeof setInterval>;
  private busy = false;
  private disposed = false;
  private outstandingProbe?: Promise<DeliveryHandshake | undefined>;
  private outstandingDelivery?: Promise<DeliveryAck | undefined>;
  private connected = false;
  private sessionId?: string;
  private pending = 0;

  constructor(
    readonly outbox: Outbox,
    readonly routeId: string,
    private readonly execute: Execute,
    private readonly log?: { appendLine(value: string): void },
    private readonly timeoutMs = 2500,
  ) {}

  async start(): Promise<void> {
    await this.outbox.initialize();
    this.timer = setInterval(() => void this.pump().catch((err) => this.report(err)), 3000);
    this.timer.unref?.();
    void this.pump().catch((err) => this.report(err));
  }

  async present(payload: NotificationPayload): Promise<string> {
    const id = await this.outbox.enqueue(payload);
    this.log?.appendLine(`[Delivery] Persisted ${id}`);
    void this.pump().catch((err) => this.report(err));
    return id;
  }

  health(): object {
    return {
      deliveryProtocol: DELIVERY_PROTOCOL,
      routeId: this.routeId,
      presenterConnected: this.connected,
      receiverSessionId: this.sessionId,
      pending: this.pending,
    };
  }

  private async bounded<T>(promise: Promise<T>): Promise<T | undefined> {
    let timer: ReturnType<typeof setTimeout>;
    try {
      return await Promise.race([
        promise,
        new Promise<undefined>((resolve) => {
          timer = setTimeout(() => resolve(undefined), this.timeoutMs);
        }),
      ]);
    } finally {
      clearTimeout(timer!);
    }
  }

  private async probe(): Promise<DeliveryHandshake | undefined> {
    // Keep at most one outstanding RPC per disconnected extension host. A timeout
    // cannot cancel executeCommand; piling up new calls would leak indefinitely.
    if (!this.outstandingProbe) {
      const challenge = randomUUID();
      const request = { protocol: DELIVERY_PROTOCOL, routeId: this.routeId, challenge };
      const task = Promise.resolve(
        this.execute<DeliveryHandshake>(COMMAND_DELIVERY_HANDSHAKE, request),
      ).then(
        (result) =>
          result?.protocol === DELIVERY_PROTOCOL &&
          result.routeId === this.routeId &&
          result.challenge === challenge &&
          typeof result.sessionId === 'string' &&
          typeof result.lease === 'string'
            ? result
            : undefined,
        () => undefined,
      );
      this.outstandingProbe = task;
      void task.finally(() => {
        if (this.outstandingProbe === task) this.outstandingProbe = undefined;
      });
    }
    return this.bounded(this.outstandingProbe);
  }

  async pump(): Promise<void> {
    if (this.busy || this.disposed) return;
    this.busy = true;
    try {
      const handshake = this.outstandingDelivery ? undefined : await this.probe();
      this.connected = !!handshake;
      this.sessionId = handshake?.sessionId;
      if (handshake) await this.outbox.heartbeat(handshake.sessionId);
      const entries = await this.outbox.entries();
      this.pending = entries.length;
      if (!handshake || this.disposed) return;
      const receivers = await this.outbox.receivers();
      const activeOwners = new Set(receivers.map((r) => r.ownerId));
      const uniqueWindow = new Set(receivers.map((r) => r.sessionId)).size === 1;
      for (const entry of entries) {
        const own = entry.notification.producerId === this.outbox.ownerId;
        // Normal delivery stays with its originating Router. Recovery is allowed
        // only after the old UI heartbeat expires, with exactly one eligible UI.
        // Two live windows for the same workspace never steal each other's queue.
        if (!own && (!uniqueWindow || activeOwners.has(entry.notification.producerId))) continue;
        if (
          entry.claimant &&
          entry.claimant !== this.outbox.ownerId &&
          activeOwners.has(entry.claimant)
        )
          continue;
        const claimed = await this.outbox.claim(entry);
        if (!claimed) continue;
        let accepted = false;
        try {
          const request = { ...handshake, notification: claimed.notification };
          const operation = Promise.resolve(
            this.execute<DeliveryAck>(COMMAND_DELIVER_NOTIFICATION, request),
          ).catch(() => undefined);
          this.outstandingDelivery = operation;
          void operation.finally(() => {
            if (this.outstandingDelivery === operation) this.outstandingDelivery = undefined;
          });
          const ack = await this.bounded(operation);
          accepted =
            ack?.protocol === DELIVERY_PROTOCOL &&
            ack.id === claimed.notification.id &&
            ack.sessionId === handshake.sessionId &&
            ack.challenge === handshake.challenge &&
            ['accepted', 'duplicate'].includes(ack.state);
          if (accepted) {
            await this.outbox.acknowledge(claimed);
            this.pending--;
            this.log?.appendLine(`[Delivery] Acknowledged ${claimed.notification.id}`);
          }
        } finally {
          if (!accepted) await this.outbox.release(claimed);
        }
        // At most one attempt per heartbeat tick; replay cannot burst through the
        // UI's rate limiter and rate-limited items remain durably queued.
        break;
      }
    } finally {
      this.busy = false;
    }
  }

  private report(err: unknown): void {
    this.log?.appendLine(`[Delivery] ${err instanceof Error ? err.message : err}`);
  }

  dispose(): void {
    this.disposed = true;
    this.connected = false;
    if (this.timer) clearInterval(this.timer);
    void this.outbox.dispose();
  }
}
