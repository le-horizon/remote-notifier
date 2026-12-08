import * as vscode from 'vscode';
import {
  NotificationPayload,
  COMMAND_SHOW_NOTIFICATION,
  COMMAND_TEST_VSCODE,
  COMMAND_TEST_SYSTEM,
  VscodePresenter,
  deliveryRouteId,
  deliveryWorkspaceIdentity,
  COMMAND_DELIVERY_HANDSHAKE,
  COMMAND_DELIVER_NOTIFICATION,
  DeliveryHandshakeRequest,
  DeliveryRequest,
} from 'remote-notifier-shared';
import { DeliveryReceiver } from './delivery/DeliveryReceiver';
import { FocusAwarePresenter } from './presenter/FocusAwarePresenter';
import { SystemPresenter } from './presenter/SystemPresenter';
import { RateLimitedPresenter } from './presenter/RateLimitedPresenter';

import { RouterAutoInstaller } from './RouterAutoInstaller';

let log: vscode.OutputChannel;

export function activate(context: vscode.ExtensionContext): void {
  log = vscode.window.createOutputChannel('Remote Notifier');
  log.appendLine('[Main] activate() called');
  log.appendLine(`[Main] Extension path: ${context.extensionPath}`);

  try {
    const vscodePresenter = new VscodePresenter(log);
    const systemPresenter = new SystemPresenter(log);
    const focusAware = new FocusAwarePresenter(vscodePresenter, systemPresenter, log);
    const presenter = new RateLimitedPresenter(focusAware);
    const routeId = deliveryRouteId(
      vscode.env.machineId,
      deliveryWorkspaceIdentity(
        vscode.workspace.workspaceFile?.path,
        (vscode.workspace.workspaceFolders ?? []).map((folder) => folder.uri.path),
      ),
    );
    const receiver = new DeliveryReceiver(routeId, context.workspaceState, (payload) =>
      presenter.tryPresent(payload),
    );
    const autoInstaller = new RouterAutoInstaller(context, log);

    const testPayload: NotificationPayload = {
      message: 'This is a test notification from Remote Notifier.',
      title: 'Remote Notifier Test',
      level: 'information',
    };

    context.subscriptions.push(
      log,
      { dispose: () => presenter.dispose() },
      vscode.commands.registerCommand(
        COMMAND_DELIVERY_HANDSHAKE,
        (request: DeliveryHandshakeRequest) => receiver.handshake(request),
      ),
      vscode.commands.registerCommand(COMMAND_DELIVER_NOTIFICATION, (request: DeliveryRequest) =>
        receiver.deliver(request),
      ),
      vscode.commands.registerCommand('remoteNotifier.pauseDelivery', async () => {
        await receiver.setPaused(true);
        vscode.window.showInformationMessage(
          'Remote Notifier: Delivery paused. New notifications remain queued on the execution host.',
        );
      }),
      vscode.commands.registerCommand('remoteNotifier.resumeDelivery', async () => {
        await receiver.setPaused(false);
        vscode.window.showInformationMessage(
          'Remote Notifier: Delivery resumed. Pending notifications will arrive gradually.',
        );
      }),
      vscode.commands.registerCommand(COMMAND_SHOW_NOTIFICATION, (payload: NotificationPayload) => {
        log.appendLine(`[Main] Received notification command: ${JSON.stringify(payload)}`);
        return presenter.present(payload);
      }),
      vscode.commands.registerCommand(COMMAND_TEST_VSCODE, () => {
        log.appendLine('[Main] Test VS Code notification triggered');
        return vscodePresenter.present(testPayload);
      }),
      vscode.commands.registerCommand(COMMAND_TEST_SYSTEM, () => {
        log.appendLine('[Main] Test System notification triggered');
        return systemPresenter.present(testPayload);
      }),
      vscode.commands.registerCommand('remoteNotifier.resetIgnoredWorkspaces', async () => {
        log.appendLine('[Main] Resetting ignored workspaces');
        await context.globalState.update('routerAutoInstaller.ignoredWorkspaces', {});
        vscode.window.showInformationMessage(
          'Remote Notifier: Ignored workspaces have been reset.',
        );
      }),
      vscode.workspace.onDidChangeWorkspaceFolders(() => autoInstaller.debouncedCheck()),
    );

    // Initial check
    autoInstaller.checkAndInstall().catch((err) => {
      log.appendLine(`[Main] Initial auto-install check failed: ${err}`);
    });

    log.appendLine('[Main] All commands registered successfully');
  } catch (err) {
    log.appendLine(`[Main] activate() FAILED: ${err}`);
    vscode.window.showErrorMessage(`Remote Notifier failed to activate: ${err}`);
  }
}

export function deactivate(): void {
  log?.appendLine('[Main] deactivate() called');
}
