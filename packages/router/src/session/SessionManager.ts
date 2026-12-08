import { randomBytes } from 'crypto';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';

import * as vscode from 'vscode';

import {
  ENV_PORT,
  ENV_ROUTE_ID,
  ENV_TOKEN,
  ENV_URL,
  SESSION_DIR,
  SESSION_FILE,
  SessionInfo,
} from 'remote-notifier-shared';

export interface SessionManagerOptions {
  sessionFilePath?: string;
  deliveryProtocol?: number;
  routeId?: string;
}

export class SessionManager implements vscode.Disposable {
  private _token: string;
  private sessionFilePath: string;
  private envCollection: vscode.EnvironmentVariableCollection;
  private readonly registryFilePath: string;

  get token(): string {
    return this._token;
  }

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly options?: SessionManagerOptions,
  ) {
    this._token = this.generateToken();
    this.sessionFilePath =
      options?.sessionFilePath ?? path.join(os.homedir(), SESSION_DIR, SESSION_FILE);
    this.registryFilePath = path.join(
      path.dirname(this.sessionFilePath),
      'sessions',
      `${process.pid}.json`,
    );
    this.envCollection = context.environmentVariableCollection;
  }

  async initialize(port: number): Promise<void> {
    await this.cleanupStaleSession();
    await this.writeSessionFile(port);
    this.setEnvironmentVariables(port);
  }

  async regenerateToken(port: number): Promise<void> {
    this._token = this.generateToken();
    await this.writeSessionFile(port);
    this.setEnvironmentVariables(port);
  }

  async dispose(): Promise<void> {
    await this.removeSessionFile();
    this.envCollection.clear();
  }

  getSessionFilePath(): string {
    return this.sessionFilePath;
  }

  private generateToken(): string {
    return randomBytes(32).toString('hex');
  }

  private async writeSessionFile(port: number): Promise<void> {
    const dir = path.dirname(this.sessionFilePath);
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });

    const workspaceFolder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '';

    const info: SessionInfo = {
      port,
      token: this._token,
      pid: process.pid,
      workspaceFolder,
      createdAt: new Date().toISOString(),
      ...(this.options?.routeId
        ? { routeId: this.options.routeId, deliveryProtocol: this.options.deliveryProtocol }
        : {}),
    };

    await fs.writeFile(this.sessionFilePath, JSON.stringify(info, null, 2), {
      mode: 0o600,
    });
    // A single session.json is shared by all windows on a host. Hooks launched
    // by Codex can match their extension-host ancestor to this private registry.
    await fs.mkdir(path.dirname(this.registryFilePath), { recursive: true, mode: 0o700 });
    const temporaryPath = `${this.registryFilePath}.tmp`;
    await fs.writeFile(temporaryPath, JSON.stringify(info, null, 2), { mode: 0o600 });
    await fs.rename(temporaryPath, this.registryFilePath);
  }

  private async removeSessionFile(): Promise<void> {
    try {
      const info: SessionInfo = JSON.parse(await fs.readFile(this.sessionFilePath, 'utf-8'));
      if (info.pid === process.pid) await fs.unlink(this.sessionFilePath);
    } catch {
      // File may not exist, that's fine
    }
    await fs.unlink(this.registryFilePath).catch(() => {});
  }

  private async cleanupStaleSession(): Promise<void> {
    try {
      const content = await fs.readFile(this.sessionFilePath, 'utf-8');
      const info: SessionInfo = JSON.parse(content);
      if (!this.isProcessRunning(info.pid)) {
        await fs.unlink(this.sessionFilePath);
      }
    } catch {
      // No existing session file or parse error
    }
  }

  private isProcessRunning(pid: number): boolean {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  }

  private setEnvironmentVariables(port: number): void {
    this.envCollection.replace(ENV_PORT, String(port));
    this.envCollection.replace(ENV_TOKEN, this._token);
    this.envCollection.replace(ENV_URL, `http://127.0.0.1:${port}/notify`);
    if (this.options?.routeId) this.envCollection.replace(ENV_ROUTE_ID, this.options.routeId);
  }
}
