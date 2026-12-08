export type NotificationLevel = 'information' | 'warning' | 'error';
export type DisplayHint = 'app' | 'system';

export interface NotificationPayload {
  message: string;
  title?: string;
  level?: NotificationLevel;
  display_hint?: DisplayHint;
  icon?: string;
  sound?: string;
  // Optional stable producer key for retries across Router endpoints.
  idempotency_key?: string;
  // Optional Codex conversation destination; omit to focus the receiving window.
  codex?: { app: 'work' | 'vscode'; thread_id: string; host_id?: string };
}

export interface SessionInfo {
  port: number;
  token: string;
  pid: number;
  workspaceFolder: string;
  createdAt: string;
  deliveryProtocol?: number;
  routeId?: string;
}

export interface NotificationResponse {
  ok: boolean;
  id?: string;
  error?: string;
  details?: string;
  delivery?: 'queued';
}
