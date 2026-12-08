import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  COMMAND_DELIVER_NOTIFICATION,
  DELIVERY_LEASE_MS,
  DELIVERY_PROTOCOL,
  RECEIVER_STALE_MS,
  DeliveryRequest,
  deliveryRouteId,
  deliveryWorkspaceIdentity,
} from 'remote-notifier-shared';

import { DeliveryReceiver } from '../../../main/src/delivery/DeliveryReceiver';
import { RateLimitedPresenter } from '../../../main/src/presenter/RateLimitedPresenter';
import { Outbox } from '../../src/delivery/Outbox';
import { ReliableDelivery } from '../../src/delivery/ReliableDelivery';

describe('durable notification delivery', () => {
  let root: string;
  let time: number;
  let store: Map<string, unknown>;
  let presented: ReturnType<typeof vi.fn>;
  let receiver: DeliveryReceiver;
  const route = deliveryRouteId('desktop-a', 'workspace-a');
  const disposables: ReliableDelivery[] = [];

  function memento() {
    return {
      get: <T>(key: string, fallback: T): T => structuredClone((store.get(key) ?? fallback) as T),
      update: async (key: string, value: unknown) => {
        store.set(key, structuredClone(value));
      },
    };
  }

  async function outbox(directory = root, max = 1000, ttl?: number) {
    const value = new Outbox(directory, () => time, max, ttl);
    await value.initialize();
    return value;
  }

  function transport(box: Outbox, ui: () => DeliveryReceiver | undefined) {
    const delivery = new ReliableDelivery(box, route, async (command, request) => {
      const target = ui();
      if (!target) throw new Error('disconnected');
      return (
        command === COMMAND_DELIVER_NOTIFICATION
          ? await target.deliver(request as DeliveryRequest)
          : target.handshake(request as DeliveryRequest)
      ) as never;
    });
    disposables.push(delivery);
    return delivery;
  }

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'notifier-outbox-'));
    time = Date.now();
    store = new Map();
    presented = vi.fn().mockResolvedValue(true);
    receiver = new DeliveryReceiver(route, memento(), presented, () => time);
  });

  afterEach(async () => {
    for (const item of disposables.splice(0)) item.dispose();
    await fs.rm(root, { recursive: true, force: true });
  });

  it('accepts to disk while disconnected and replays after reconnection', async () => {
    const box = await outbox();
    let online = false;
    const delivery = transport(box, () => (online ? receiver : undefined));
    const id = await box.enqueue({
      message: 'offline',
      title: 'Original',
      codex: { app: 'vscode', thread_id: '11111111-1111-4111-8111-111111111111' },
    });
    await delivery.pump();
    expect(presented).not.toHaveBeenCalled();
    expect((await box.entries()).map((e) => e.notification.id)).toEqual([id]);
    online = true;
    await delivery.pump();
    expect(presented).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'offline',
        title: 'Original',
        codex: expect.objectContaining({ app: 'vscode' }),
      }),
    );
    expect(await box.entries()).toHaveLength(0);
    expect(await box.accepted(id)).toBe(true);
  });

  it('survives restart and recovers notifications still produced by an alive stale Router', async () => {
    const old = await outbox();
    await old.heartbeat('old-window');
    await old.enqueue({ message: 'before reconnect' });
    const current = await outbox();
    const delivery = transport(current, () => receiver);
    await delivery.pump();
    expect(presented).not.toHaveBeenCalled();
    time += RECEIVER_STALE_MS + 1;
    await delivery.pump();
    expect(presented).toHaveBeenCalledTimes(1);
    await old.enqueue({ message: 'from the still-running old process' });
    await delivery.pump();
    expect(presented).toHaveBeenCalledTimes(2);
    expect(await old.entries()).toHaveLength(0);
  });

  it('recovers a claim left by a crashed consumer', async () => {
    const old = await outbox();
    await old.enqueue({ message: 'in flight at crash' });
    await old.claim((await old.entries())[0]);
    await old.heartbeat('old-window');
    const current = await outbox();
    const delivery = transport(current, () => receiver);
    time += RECEIVER_STALE_MS + 1;
    await delivery.pump();
    expect(presented).toHaveBeenCalledTimes(1);
    expect(await current.entries()).toHaveLength(0);
  });

  it('does not steal another live window or recover into an ambiguous workspace', async () => {
    const old = await outbox();
    await old.enqueue({ message: 'belongs to old window' });
    await old.heartbeat('old-window');
    const current = await outbox();
    const delivery = transport(current, () => receiver);
    await delivery.pump();
    expect(presented).not.toHaveBeenCalled();
    time += RECEIVER_STALE_MS + 1;
    const other = await outbox();
    await other.heartbeat('another-live-window');
    await delivery.pump();
    expect(presented).not.toHaveBeenCalled();
    await current.enqueue({ message: 'own notification' });
    await delivery.pump();
    expect(presented).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'own notification' }),
    );
    expect((await old.entries())[0].notification.payload.message).toBe('belongs to old window');
  });

  it('rejects mismatched routes, receiver sessions, challenges and expired leases', async () => {
    const box = await outbox();
    await box.enqueue({ message: 'fenced' });
    const item = (await box.entries())[0].notification;
    expect(
      receiver.handshake({ protocol: DELIVERY_PROTOCOL, routeId: 'other', challenge: 'a' }),
    ).toBeUndefined();
    const hello = receiver.handshake({
      protocol: DELIVERY_PROTOCOL,
      routeId: route,
      challenge: 'a',
    })!;
    expect(
      await receiver.deliver({ ...hello, challenge: 'wrong', notification: item }),
    ).toBeUndefined();
    const reloaded = new DeliveryReceiver(route, memento(), presented, () => time);
    expect(await reloaded.deliver({ ...hello, notification: item })).toBeUndefined();
    time += DELIVERY_LEASE_MS + 1;
    expect(await receiver.deliver({ ...hello, notification: item })).toBeUndefined();
    expect(presented).not.toHaveBeenCalled();
  });

  it('deduplicates after a lost acknowledgement, including receiver reload', async () => {
    const box = await outbox();
    const id = await box.enqueue({ message: 'once', idempotency_key: 'notif_0123456789abcdef' });
    const item = (await box.entries())[0].notification;
    const hello = receiver.handshake({
      protocol: DELIVERY_PROTOCOL,
      routeId: route,
      challenge: 'lost-reply',
    })!;
    expect((await receiver.deliver({ ...hello, notification: item }))?.state).toBe('accepted');
    receiver = new DeliveryReceiver(route, memento(), presented, () => time);
    const delivery = transport(box, () => receiver);
    await delivery.pump();
    expect(presented).toHaveBeenCalledTimes(1);
    expect(await box.accepted(id)).toBe(true);
    expect(await box.enqueue({ message: 'retry', idempotency_key: id })).toBe(id);
    expect(await box.entries()).toHaveLength(0);
  });

  it('keeps rate-limited entries queued without recording false delivery', async () => {
    const box = await outbox();
    let allowed = false;
    receiver = new DeliveryReceiver(
      route,
      memento(),
      async (payload) => (allowed ? presented(payload) : false),
      () => time,
    );
    const delivery = transport(box, () => receiver);
    const id = await box.enqueue({ message: 'retry later' });
    await delivery.pump();
    expect(await box.accepted(id)).toBe(false);
    expect(await box.entries()).toHaveLength(1);
    allowed = true;
    await delivery.pump();
    expect(await box.accepted(id)).toBe(true);
  });

  it('persists pause across a window reload and resumes without dropping entries', async () => {
    await receiver.setPaused(true);
    receiver = new DeliveryReceiver(route, memento(), presented, () => time);
    const box = await outbox();
    await box.enqueue({ message: 'paused' });
    const delivery = transport(box, () => receiver);
    await delivery.pump();
    expect(presented).not.toHaveBeenCalled();
    await receiver.setPaused(false);
    await delivery.pump();
    expect(presented).toHaveBeenCalledTimes(1);
  });

  it('does not treat legacy undefined responses or invalid acknowledgements as receipt', async () => {
    const box = await outbox();
    await box.enqueue({ message: 'no false success' });
    const execute = vi.fn().mockResolvedValue(undefined);
    const delivery = new ReliableDelivery(box, route, execute);
    disposables.push(delivery);
    await delivery.pump();
    expect(await box.entries()).toHaveLength(1);
    const live = transport(box, () => receiver);
    await live.pump();
    expect(await box.entries()).toHaveLength(0);
  });

  it('serializes concurrent duplicates in the UI', async () => {
    const box = await outbox();
    await box.enqueue({ message: 'concurrent' });
    const hello = receiver.handshake({
      protocol: DELIVERY_PROTOCOL,
      routeId: route,
      challenge: 'a',
    })!;
    const request = { ...hello, notification: (await box.entries())[0].notification };
    const replies = await Promise.all([receiver.deliver(request), receiver.deliver(request)]);
    expect(replies.map((r) => r?.state)).toEqual(['accepted', 'duplicate']);
    expect(presented).toHaveBeenCalledTimes(1);
  });

  it('atomically accepts concurrent producers and has one claim winner', async () => {
    const a = await outbox();
    const b = await outbox();
    await Promise.all(
      Array.from({ length: 24 }, (_, i) => (i % 2 ? a : b).enqueue({ message: `event ${i}` })),
    );
    const entries = await a.entries();
    expect(entries).toHaveLength(24);
    const claims = await Promise.all([a.claim(entries[0]), b.claim(entries[0])]);
    expect(claims.filter(Boolean)).toHaveLength(1);
    if (process.platform !== 'win32') {
      expect((await fs.stat(entries[1].file)).mode & 0o777).toBe(0o600);
      expect((await fs.stat(path.join(root, 'pending'))).mode & 0o777).toBe(0o700);
    }
  });

  it('expires old items, quarantines corruption and rejects overflow', async () => {
    const box = await outbox(root, 1, 1000);
    await box.enqueue({ message: 'first' });
    await expect(box.enqueue({ message: 'second' })).rejects.toThrow('full');
    time += 1001;
    expect(await box.entries()).toHaveLength(0);
    await fs.writeFile(path.join(root, 'pending', 'notif_0000000000000000.json'), '{broken');
    expect(await box.entries()).toHaveLength(0);
    expect(await fs.readdir(path.join(root, 'invalid'))).toHaveLength(1);
    await box.enqueue({ message: 'after expiry' });
    expect(await box.entries()).toHaveLength(1);
  });

  it('rejects oversized records instead of accepting an unreplayable file', async () => {
    const box = await outbox();
    await expect(
      box.enqueue({ message: 'short', extra: 'x'.repeat(65536) } as never),
    ).rejects.toThrow('record limit');
    expect(await box.entries()).toHaveLength(0);
  });

  it('separates machines and complete workspace definitions', () => {
    const workspace = deliveryWorkspaceIdentity('/work/a.code-workspace', ['/same']);
    expect(deliveryRouteId('mac-a', workspace)).not.toBe(deliveryRouteId('mac-b', workspace));
    expect(workspace).not.toBe(deliveryWorkspaceIdentity('/work/b.code-workspace', ['/same']));
    expect(deliveryWorkspaceIdentity(undefined, ['/a', '/b'])).toBe(
      deliveryWorkspaceIdentity(undefined, ['/b', '/a']),
    );
  });

  it('does not accumulate RPC calls when a stale connection never responds', async () => {
    const box = await outbox();
    const execute = vi.fn(() => new Promise<never>(() => {}));
    const delivery = new ReliableDelivery(box, route, execute, undefined, 5);
    disposables.push(delivery);
    await delivery.pump();
    await delivery.pump();
    await delivery.pump();
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it('reports rate-limit refusal without invoking the presenter', async () => {
    const inner = { present: vi.fn().mockResolvedValue(undefined) };
    const limited = new RateLimitedPresenter(inner, 1, 60_000);
    expect(await limited.tryPresent({ message: 'first' })).toBe(true);
    expect(await limited.tryPresent({ message: 'queued' })).toBe(false);
    expect(inner.present).toHaveBeenCalledTimes(1);
    limited.dispose();
  });
});
