import { createHash } from 'crypto';

import { NotificationPayload } from './types';

export const DELIVERY_PROTOCOL = 1;
export const COMMAND_DELIVERY_HANDSHAKE = 'remoteNotifier.deliveryHandshake';
export const COMMAND_DELIVER_NOTIFICATION = 'remoteNotifier.deliverNotification';
export const DELIVERY_LEASE_MS = 8_000;
export const RECEIVER_STALE_MS = 12_000;
export const DELIVERY_MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const NOTIFICATION_ID = /^notif_[0-9a-f]{16}$/;

export function deliveryWorkspaceIdentity(
  workspaceFile: string | undefined,
  folders: readonly string[],
): string {
  return workspaceFile
    ? `workspace:${workspaceFile}`
    : `folders:${JSON.stringify([...folders].sort())}`;
}

// machineId comes from VS Code's client telemetry initialization in both UI
// and workspace extension hosts. The handshake verifies the computed identity.
// Different remote machines have separate stores even with identical folders.
export function deliveryRouteId(machineId: string, workspaceFolder: string): string {
  return createHash('sha256').update(`${machineId}\0${workspaceFolder}`).digest('hex');
}

export interface DeliveryHandshakeRequest {
  protocol: number;
  routeId: string;
  challenge: string;
}

export interface DeliveryHandshake extends DeliveryHandshakeRequest {
  sessionId: string;
  lease: string;
}

export interface QueuedNotification {
  id: string;
  createdAt: number;
  producerId: string;
  payload: NotificationPayload;
}

export interface DeliveryRequest extends DeliveryHandshake {
  notification: QueuedNotification;
}

export interface DeliveryAck {
  protocol: number;
  id: string;
  sessionId: string;
  challenge: string;
  state: 'accepted' | 'duplicate' | 'retry';
}

export function validQueuedNotification(value: unknown): value is QueuedNotification {
  if (!value || typeof value !== 'object') return false;
  const item = value as QueuedNotification;
  return (
    typeof item.id === 'string' &&
    NOTIFICATION_ID.test(item.id) &&
    Number.isFinite(item.createdAt) &&
    typeof item.producerId === 'string' &&
    /^[0-9a-f-]{36}$/.test(item.producerId) &&
    !!item.payload &&
    typeof item.payload.message === 'string' &&
    item.payload.message.length > 0 &&
    item.payload.message.length <= 1100 &&
    (item.payload.title === undefined ||
      (typeof item.payload.title === 'string' && item.payload.title.length <= 100))
  );
}
