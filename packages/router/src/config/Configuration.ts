import * as vscode from 'vscode';

import { NotificationLevel } from 'remote-notifier-shared';

export class Configuration {
  private get config() {
    return vscode.workspace.getConfiguration('remoteNotifier');
  }

  get enabled(): boolean {
    return this.config.get('enabled', true);
  }

  get port(): number {
    return this.config.get('port', 0);
  }

  get maxBodySize(): number {
    return this.config.get('maxBodySize', 65536);
  }

  get notificationLevel(): NotificationLevel {
    return this.config.get('notificationLevel', 'information');
  }

  get showTimestamp(): boolean {
    return this.config.get('showTimestamp', false);
  }

  get maxPendingNotifications(): number {
    const value = this.config.get<number>('maxPendingNotifications', 1000);
    return Number.isFinite(value) ? Math.min(10000, Math.max(1, Math.floor(value))) : 1000;
  }

  get notificationRetentionHours(): number {
    const value = this.config.get<number>('notificationRetentionHours', 24);
    return Number.isFinite(value) ? Math.min(168, Math.max(0.1, value)) : 24;
  }
}
