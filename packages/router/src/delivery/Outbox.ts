import { randomBytes, randomUUID } from 'crypto';
import * as fs from 'fs/promises';
import * as path from 'path';

import {
  DELIVERY_MAX_AGE_MS,
  NOTIFICATION_ID,
  NotificationPayload,
  QueuedNotification,
  RECEIVER_STALE_MS,
  validQueuedNotification,
} from 'remote-notifier-shared';

interface ReceiverRecord {
  ownerId: string;
  sessionId: string;
  seenAt: number;
}

export interface OutboxEntry {
  file: string;
  notification: QueuedNotification;
  claimant?: string;
}

export class Outbox {
  readonly ownerId = randomUUID();
  constructor(
    readonly directory: string,
    private readonly now = Date.now,
    private readonly maxPending = 1000,
    private readonly maxAgeMs = DELIVERY_MAX_AGE_MS,
  ) {}

  async initialize(): Promise<void> {
    for (const dir of ['pending', 'claims', 'receipts', 'receivers', 'invalid']) {
      await fs.mkdir(path.join(this.directory, dir), { recursive: true, mode: 0o700 });
    }
  }

  private async atomicFile(file: string, value: unknown, createOnly = false): Promise<void> {
    const temporary = `${file}.${randomUUID()}.tmp`;
    const handle = await fs.open(temporary, 'wx', 0o600);
    try {
      await handle.writeFile(JSON.stringify(value));
      await handle.sync();
    } finally {
      await handle.close();
    }
    try {
      if (createOnly) await fs.link(temporary, file);
      else await fs.rename(temporary, file);
    } finally {
      await fs.unlink(temporary).catch(() => {});
    }
  }

  private receiptFile(id: string): string {
    return path.join(this.directory, 'receipts', `${id}.json`);
  }

  async accepted(id: string): Promise<boolean> {
    try {
      await fs.access(this.receiptFile(id));
      return true;
    } catch {
      return false;
    }
  }

  async enqueue(payload: NotificationPayload): Promise<string> {
    const id = payload.idempotency_key ?? `notif_${randomBytes(8).toString('hex')}`;
    if (!NOTIFICATION_ID.test(id)) throw new Error('Invalid idempotency key');
    if (await this.accepted(id)) return id;
    const entries = await this.entries();
    if (entries.some((entry) => entry.notification.id === id)) return id;
    if (entries.length >= this.maxPending) throw new Error('Notification outbox is full');
    const item: QueuedNotification = {
      id,
      createdAt: this.now(),
      producerId: this.ownerId,
      payload,
    };
    // Never accept a record the bounded outbox reader cannot replay.
    if (!validQueuedNotification(item) || Buffer.byteLength(JSON.stringify(item)) > 65536) {
      throw new Error('Notification exceeds the outbox record limit');
    }
    try {
      await this.atomicFile(path.join(this.directory, 'pending', `${id}.json`), item, true);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    }
    return id;
  }

  async heartbeat(sessionId: string): Promise<void> {
    await this.atomicFile(path.join(this.directory, 'receivers', `${this.ownerId}.json`), {
      ownerId: this.ownerId,
      sessionId,
      seenAt: this.now(),
    });
  }

  async receivers(): Promise<ReceiverRecord[]> {
    const result: ReceiverRecord[] = [];
    for (const name of await fs.readdir(path.join(this.directory, 'receivers'))) {
      if (!/^[0-9a-f-]{36}\.json$/.test(name)) continue;
      try {
        const value = JSON.parse(
          await fs.readFile(path.join(this.directory, 'receivers', name), 'utf8'),
        );
        if (
          value.ownerId === name.slice(0, -5) &&
          typeof value.sessionId === 'string' &&
          value.seenAt <= this.now() &&
          this.now() - value.seenAt < RECEIVER_STALE_MS
        )
          result.push(value);
      } catch {
        /* Ignore incomplete/stale owner records; never treat a PID as connectivity. */
      }
    }
    return result;
  }

  async entries(): Promise<OutboxEntry[]> {
    const result: OutboxEntry[] = [];
    const locations = [
      {
        directory: path.join(this.directory, 'pending'),
        claimant: undefined as string | undefined,
      },
    ];
    for (const owner of await fs.readdir(path.join(this.directory, 'claims'))) {
      if (/^[0-9a-f-]{36}$/.test(owner))
        locations.push({ directory: path.join(this.directory, 'claims', owner), claimant: owner });
    }
    for (const location of locations) {
      for (const name of await fs.readdir(location.directory).catch(() => [] as string[])) {
        if (!/^notif_[0-9a-f]{16}\.json$/.test(name)) continue;
        const file = path.join(location.directory, name);
        try {
          const stat = await fs.lstat(file);
          if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 65536) continue;
          const item: unknown = JSON.parse(await fs.readFile(file, 'utf8'));
          if (!validQueuedNotification(item) || `${item.id}.json` !== name) {
            await fs.rename(file, path.join(this.directory, 'invalid', `${name}.${randomUUID()}`));
            continue;
          }
          if (this.now() - item.createdAt > this.maxAgeMs || (await this.accepted(item.id))) {
            await fs.unlink(file);
            continue;
          }
          result.push({ file, notification: item, claimant: location.claimant });
        } catch (err) {
          if (err instanceof SyntaxError)
            await fs
              .rename(file, path.join(this.directory, 'invalid', `${name}.${randomUUID()}`))
              .catch(() => {});
          else if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
        }
      }
    }
    // Receipts need only live as long as the maximum notification age.
    for (const name of await fs.readdir(path.join(this.directory, 'receipts'))) {
      if (!/^notif_[0-9a-f]{16}\.json$/.test(name)) continue;
      const file = path.join(this.directory, 'receipts', name);
      const stat = await fs.stat(file).catch(() => undefined);
      if (stat && this.now() - stat.mtimeMs > this.maxAgeMs) await fs.unlink(file).catch(() => {});
    }
    return result.sort(
      (a, b) =>
        a.notification.createdAt - b.notification.createdAt ||
        a.notification.id.localeCompare(b.notification.id),
    );
  }

  async claim(entry: OutboxEntry): Promise<OutboxEntry | undefined> {
    const directory = path.join(this.directory, 'claims', this.ownerId);
    await fs.mkdir(directory, { recursive: true, mode: 0o700 });
    const file = path.join(directory, `${entry.notification.id}.json`);
    if (file === entry.file) return entry;
    try {
      await fs.rename(entry.file, file);
      return { ...entry, file, claimant: this.ownerId };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw err;
    }
  }

  async acknowledge(entry: OutboxEntry): Promise<void> {
    await this.atomicFile(this.receiptFile(entry.notification.id), { acceptedAt: this.now() });
    await fs.unlink(entry.file).catch(() => {});
  }

  async release(entry: OutboxEntry): Promise<void> {
    await fs
      .rename(entry.file, path.join(this.directory, 'pending', `${entry.notification.id}.json`))
      .catch(() => {});
  }

  async dispose(): Promise<void> {
    await fs.unlink(path.join(this.directory, 'receivers', `${this.ownerId}.json`)).catch(() => {});
  }
}
