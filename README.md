# Remote Notifier

> ### Stay informed about progress of your work without having to babysit it!

<p align="center">
  <img src="https://raw.githubusercontent.com/ripper37/remote-notifier/master/assets/example_notification.png" height="146">
</p>

**Remote Notifier** lets you trigger notifications from remote environments like
SSH, Docker or WSL and receive them instantly on your local machine through VS
Code.

Whether you're building your code, running tests, using some tools, or working
with an AI agents, you no longer need to keep checking back or risk missing
anything.

### Why Remote Notifier?

Working in remote environments often means losing visibility. \
You start a long-running task and then either:

- have to keep checking if it’s done already
- forget about it and come back way too late
- miss that it failed early, did nothing useful and wasted your time

This extension fixes that by allowing you to get instant notifications about
progress of your work regardless of where the work is done.

**No extra dependencies, no complex configuration, just pure productivity!**

## How It Works

**Remote Notifier** consists of two VS Code extensions:

### 🔔 [Remote Notifier](https://marketplace.visualstudio.com/items?itemName=ddyndo.remote-notifier)

- Main extension
- Runs on your local machine (UI side of the VS Code)
- Checks if the Router helper extension is installed in current workspace and
  suggests installing it if it's missing
- Receives notifications from the Router extension
- Displays them as either in-app or system level notifications

### 🔀 [Remote Notifier (Router)](https://marketplace.visualstudio.com/items?itemName=ddyndo.remote-notifier-router)

- Helper extension
- Runs where your workspace is (local or remote: SSH, WSL, Docker, ...)
- Exposes a simple local HTTP endpoint and installs a `code-notify` convenience
  script to simplify using it
- Allows scripts, tools, or terminal commands to trigger notifications
- Saves accepted notifications on the workspace host until the local presenter acknowledges them,
  including while the desktop is disconnected

Neither of them require any external dependencies, 3rd party binaries or manual
configuration to work!

### Platform Support

| Component                    | Windows 10/11 |       macOS       |             Linux             |
| ---------------------------- | :-----------: | :---------------: | :---------------------------: |
| Main extension (UI)          |      Yes      |        Yes        |              Yes              |
| Router extension (workspace) |      Yes      |        Yes        |              Yes              |
| `code-notify` CLI            | `.cmd` script |    Bash script    |          Bash script          |
| OS notifications             |  SnoreToast   | terminal-notifier |          notify-send          |
| Notification sound           |      Yes      |        Yes        | Desktop environment dependent |

## How To Use

### Install extensions

1. Install the [**Remote Notifier**](https://marketplace.visualstudio.com/items?itemName=ddyndo.remote-notifier)
   extension.
2. The extension will detect if the
   [**Remote Notifier (Router)**](https://marketplace.visualstudio.com/items?itemName=ddyndo.remote-notifier-router)
   helper extension is missing in your current workspace and suggest to install
   it - simply click <kbd>Install in ...</kbd> button to install it.

Once installed, you are ready to configure your scripts and tools manually with
the [`code-notify` helper script](#code-notify-cli) or use built-in
[automatic configuration](#automatic-configuration) for supported tools! 🎉

> [!IMPORTANT]
> The Router helper extension needs to be installed on your current workspace
> (either local or remote) to be able to use it. If you use multiple separate
> workspaces (remote machines, WSL systems, containers) you will have to install
> it on each of them separately to use it there.
>
> It is recommended to watch for suggestions from the main extension and install
> the Router extension whenever prompted.

### Manual installation

Alternatively, you can also download latest version of both extensions from the
[GitHub project page](https://github.com/RippeR37/remote-notifier/releases)
and install them manually by:

1. Opening Command Palette (e.g. <kbd>F1</kbd>)
2. Choosing the `Extensions: Install from VSIX...` command and selecting the
   downloaded files

### `code-notify` CLI

The easiest way to send notifications is through the **`code-notify` CLI**
convenience script.

The script should be installed automatically (if it's not already present in the
workspace) whenever you open a workspace with the Router extension installed.

If for some reason the convenience script is not present in your workspace you
can also manually trigger its installation:

1. Open command palette (e.g. <kbd>F1</kbd>)
2. Find and choose:
   `Remote Notifier: Install code-notify command in current workspace`
3. Restart terminal, if you had it open

This will copy over the `code-notify.sh`/`code-notify.cmd` script and ensure its
on PATH. Once this is done you can trigger notifications manually or configure
your tools to call it when needed:

```bash
code-notify "Build completed"                    # message only
code-notify "Build" "Completed successfully"     # title + message
code-notify -i my_build_icon "Build" "Done"      # use custom icon key
code-notify -d system "Build" "Done"             # hint presentation as system notification
code-notify -d app "Build" "Done"                # hint presentation as VS Code toast
```

> [!NOTE]
> By default, to reduce distractions, Remote Notifier shows notifications as
> VS Code toasts when the editor has focus and system level notifications when
> it doesn't. You can configure this behavior.

> [!TIP]
> You can use this script from any context in your workspace, it doesn't have to
> be from VS Code integrated terminal! You can connect to your remote machine
> separately from VS Code instance and still use it to trigger notifications
> for your local machine.
>
> As long as the workspace is opened in VS Code, the local HTTP endpoint is open
> and VS Code will route notifications from your workspace to your local
> machine!

### Automatic configuration

This extension comes with a few options to auto-configure your favorite tools
to trigger notifications automatically (e.g. whenever they finish processing of
your prompt or require your permission to use a tool).

Currently supported tools:

- **Claude Code**
- **Codex**
- **Gemini CLI**

To automatically configure a tool simply:

1. Open Command Palette (e.g. <kbd>F1</kbd>)
2. Select
   `Remote Notifier: Auto-configure notifications in current workspace for...`
3. Select tool you want to auto-configure

These auto-configurations simply update your tool's config files and specify
hooks that invoke `code-notify` script with proper messages for given events.

> [!IMPORTANT]
> This will configure your tool only in the current workspace. If you switch to
> a different one (e.g. different remote machine) you will have to configure it
> separately.

### Triggering notifications manually (not recommended)

If you don't want to use provided `code-notify` script, you can simply make a
HTTP POST requests to `127.0.0.1` on a specific port.

In VS Code's integrated terminal, environment variables are set automatically:

```bash
curl -s -X POST $REMOTE_NOTIFIER_URL \
  -H "Authorization: Bearer $REMOTE_NOTIFIER_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"message": "Done!", "level": "information"}'
```

Outside of VS Code integrated terminal you can retrieve port and authentication
token from `~/.remote-notifier/session.json`.

### Custom icons

System notifications use a built-in icon by default. You can configure custom
icons per notification source by mapping icon keys to file paths in your
settings:

```json
{
  "remoteNotifier.iconMappings": {
    "ICON_CLAUDE_CODE": "/path/to/claude-icon.png",
    "ICON_CI": "/path/to/ci-icon.png"
  }
}
```

and then passing the icon key when sending a notification:

```bash
code-notify -i ICON_CI "CI" "Pipeline passed"
```

If the key isn't found in the mappings, the default icon will be used.

> [!CAUTION]
> Support for this feature is OS-dependent and may not work on some systems.

### Custom sounds

By default system notifications use default bell sound (OS-specific) for
every notification. You can disable or specify a custom sound cue in the
[extension settings](#configuration).

Furthermore, you can also specify a mapping between sound cue keys and paths
(similarly to icons above) and trigger a specific sound cue for by a specific
notification with `-s <CUE_KEY>` like that:

```bash
code-notify -s CUE_SUCCESS "CI" "Tests passed"
```

### Display hints

Scripts can suggest how a notification should be displayed by passing
a `display_hint`:

```bash
code-notify -d system "Deploy" "Started"    # suggest OS notification
code-notify -d app "Build" "Done"           # suggest VS Code toast
```

This is only a hint, not a guarantee. It is respected only when the
`systemNotifications` configuration is set to `auto` mode (the default), where
it overrides the focus-based routing.

In both `always` or `never` modes the hint is ignored and the user's configured
preference takes precedence.

### Troubleshooting

If you have any issues you should:

1. Verify that **both** extensions are installed in current workspace
2. Use `Remote Notifier: Test <...> notifications` helper commands to check if
   one or both of the presentation systems work or not
3. Check configuration of app notifications in your system settings
4. Open `Output` panel (`View` -> `Output`), select `Remote Notifier` log
   sources and see if there are any errors there that may narrow it down
   - Each extension will have its own log source, so be sure to check both

#### macOS accepts a notification but shows no banner

A successful presenter command or delivery receipt does not prove that macOS
displayed a banner. Check both the app's permission and the system's presentation
policy:

1. In **System Settings > Notifications**, enable notifications and a banner or
   alert style for the sending app. Remote Notifier uses the bundled
   **terminal-notifier** identity; Work's native notifications use the
   **ChatGPT/Work app** entry instead.
2. Check Focus settings and the separate **when mirroring or sharing the display**
   setting. On macOS Tahoe, select **Allow Notifications** there if you want
   banners during display sharing or capture, or stop sharing before testing.
   This choice applies to notifications from all apps during sharing. Enabling
   an app's notification permission alone does not override this setting.
3. Send a fresh test with another app in the foreground. A notification can be
   accepted into Notification Center while its banner is suppressed. In the
   observed screen-sharing case, macOS logged `display shared` as the suppression
   reason even though the app's notification permission was enabled.

Setting names can vary by macOS version. These operating-system policies also
apply to native app notifications outside this extension.

#### Native Work remote notifications

The Work desktop app can send its own notifications for an SSH-hosted chat.
Those notifications use the app's native notification path, independently of
Remote Notifier, its Router outbox, and the optional Codex hook example. A native
Work banner therefore does not require a VS Code Router or Homebrew notifier.
The optional hook's remote path still requires a reachable Router; native app
delivery does not demonstrate that the hook or Router delivered anything.

To check native Work delivery and its click destination:

1. Open a fresh test chat on the intended SSH host in Work.
2. Ask for a short delayed reply, then switch to another app before it finishes.
3. After its completion banner appears, click it and confirm that Work opens
   that exact chat on the intended remote host.

This was manually verified with a Linux SSH host and the macOS Work app after
allowing notifications during display sharing. Work's own notification/focus
settings still apply; this check does not exercise the Router's reconnect queue.

### Clicking macOS notifications

Clicking a system notification brings its originating VS Code window to the foreground,
including an SSH window when other VS Code windows are open. This uses VS Code's
window-specific focus command and requires VS Code 1.128 or newer on the local machine.
Existing notification requests retain their behavior. The optional
[Codex hook example](examples/codex/README.md) also carries a conversation destination
and distinguishes VS Code from the Work desktop app.

macOS notifications retain the bundled terminal-notifier identity. Enable notifications
for that app in System Settings. Both the notification body and Notification Center's
Show action open the destination. Notifications have no automatic expiry; opening or
dismissing one consumes that notification. Dismissing it does not change focus.
The helper stays running while its notification is present and exits when it is
opened, dismissed, or removed from Notification Center.

### Offline delivery and reconnect recovery

The Router persists accepted requests in a private outbox on the execution host
(`~/.remote-notifier/outbox/`). A successful `/notify` response includes the stable
notification `id` and `delivery: "queued"`; it means saved for delivery, not proof
that the operating system displayed a banner. The Router removes an item only
after the local presenter acknowledges it. Reconnection and window reloads replay
pending items gradually, preserving their text and click destination. Rate-limited
items remain queued. The default retention is 24 hours with a 1,000-item limit.

| Situation                                                             | Result                                                                                                                                                                 |
| --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Local presenter is connected                                          | Save the request, present it, persist the receipt, then remove the pending item.                                                                                       |
| Desktop is disconnected or delivery is paused                         | Accept requests while the Router is running; keep them on the execution host.                                                                                          |
| Window reloads or Router restarts                                     | Read the same on-disk outbox and retry eligible pending items after reconnecting.                                                                                      |
| An upgraded old Router remains alive but loses its desktop connection | A connected Router for the same client/workspace can recover its entries after the old receiver heartbeat expires. The old process can continue accepting new entries. |
| A request or acknowledgement is retried                               | Reuse its ID; receipts suppress ordinary duplicate presentation, including across UI reloads.                                                                          |
| Pending retention expires                                             | Remove the expired item without presenting it.                                                                                                                         |
| Outbox is full or a record cannot be saved                            | Return an error instead of claiming queue acceptance.                                                                                                                  |

Replay normally attempts one item about every three seconds, oldest eligible item
first. It still respects the local presenter's rate limit of five notifications
per 15 seconds. A request can trigger an earlier attempt, so these are scheduling
intervals rather than an arrival-time guarantee. Queue settings apply when the
Router activates; reload the affected window after changing them. Concurrent
Router producers can briefly exceed the configured capacity because each checks
the shared pending count before its own atomic write.

An old Router that remains running can continue accepting notifications into the
same outbox. A new Router can recover them after the old receiver's heartbeat
expires (about 12 seconds). This does not kill extension hosts or Codex backends.
Outboxes are separated by desktop client and complete workspace identity. If
multiple live windows share the same identity, recovery waits until the destination
is unambiguous rather than choosing another window. Normal delivery stays with the
originating Router. Authenticated `GET /delivery` reports presenter connectivity
and pending count; `/health` continues to report only the HTTP server's health.
The status bar's active HTTP address likewise indicates that the Router is
listening, not that its local presenter is connected. `/delivery` is refreshed by
the delivery loop, so its pending count can lag a request by one poll.

Both extensions must support this delivery protocol. A Router from before this
upgrade cannot persist notifications or recover ones it already dropped. At least
one Router must be running to accept new HTTP requests. Delivery is at least once:
receipts prevent ordinary retry duplicates, but a crash between presentation and
persisting its receipt can produce a duplicate. Notification permissions and OS
presentation remain outside the acknowledgement guarantee. The transport is
independent of Codex/Claude and the desktop OS; native presentation and click
support retain the platform behavior described above.

Use **Remote Notifier: Pause notification delivery** to retain new notifications
without presenting them, and **Resume notification delivery** to drain the queue.
The pause applies to the current window/workspace and survives a reload.

Clients may supply `idempotency_key: "notif_0123456789abcdef"` (16 lowercase hex
digits) to deduplicate retries within the retention period. The Codex hook example
reuses one key if a dead endpoint must be retried against an upgraded Router for
the exact same client/workspace route. It never guesses from another window's
global session file. Legacy session files lack this identity and require an
upgrade/reload before endpoint recovery can be relied upon.

The `code-notify` CLI keeps its existing endpoint-selection behavior: terminals
with inherited credentials use that endpoint, otherwise it reads the shared
session file. It does not automatically retry a dead endpoint or add an
idempotency key. Open a fresh integrated terminal after reloading a window. With
multiple windows, send from the originating window's terminal; the shared session
file alone cannot identify which window you intended. The optional Codex hook's
same-route endpoint recovery is separate from this CLI behavior.

#### Test queue persistence and reconnect in VS Code

Use an idle test workspace. This procedure works without Codex or Claude and
does not require killing any processes or disconnecting your computer's network.

1. Install **both extensions from a build containing this delivery protocol**:
   Main on the desktop and Router on the workspace host (for SSH, install Router
   on the SSH host). Reload only the test window to activate them. An older Main
   with a new Router cannot acknowledge queued notifications; an older Router
   cannot queue them. Updating only one side is not a complete upgrade.
2. Open a **new integrated terminal in that window**. If `code-notify` is missing,
   run **Remote Notifier: Install code-notify command in current workspace**, then
   open another terminal. On a Windows workspace host use `code-notify.cmd`.
3. Run a baseline notification:

   ```sh
   code-notify -d system "Recovery baseline" "Online before the test"
   ```

   Confirm it appears. If it does not, check OS permissions and
   `remoteNotifier.systemNotifications` first (`never` overrides the system hint).
   **Remote Notifier: Test system notifications** is also useful for this baseline,
   but it bypasses the Router/outbox and must not be used to enqueue test items.

4. Open the Command Palette with <kbd>F1</kbd> and run
   **Remote Notifier: Pause notification delivery**. The confirmation says that
   new notifications remain queued on the execution host.
5. Send two distinct notifications from that terminal:

   ```sh
   code-notify -d system "Recovery A" "Queued before reload"
   code-notify -d system "Recovery B" "Must survive the window reload"
   ```

   Both commands should succeed, but neither alert should appear while paused.
   In **View → Output**, select the workspace/Router **Remote Notifier** channel.
   It should log `[Delivery] Persisted notif_...` for each request and no
   corresponding acknowledgement yet. Pending JSON records reside under
   `~/.remote-notifier/outbox/<routeId>/pending/` (or temporarily `claims/`).

6. In **that test window**, run **Developer: Reload Window**. Reopen the same
   workspace and wait for Router activation. Pause is persisted for the
   workspace: A and B should still be waiting, even though the extension hosts
   have restarted. Reloading unrelated VS Code windows is unnecessary.
7. Run **Remote Notifier: Resume notification delivery** in the test window.
   Expect A and B to arrive gradually, normally within several seconds. Recovery
   from another Router's stale heartbeat may take about 12 seconds plus polling
   time. Allow about 20 seconds for this small test queue, longer for a backlog.
8. Check the Router output for `[Delivery] Acknowledged notif_...` for both IDs.
   The pending records should disappear and corresponding receipt records should
   exist under `receipts/`. On macOS, switch to another VS Code window and click
   either alert's body or Notification Center **Show** button: it should focus
   the test SSH window. Plain CLI alerts select the window; opening a particular
   Codex conversation additionally requires the optional `codex` metadata.
9. Open a **fresh integrated terminal** after the reload and send:

   ```sh
   code-notify -d system "Recovery C" "New notification after reconnect"
   ```

   It should appear normally. Finish with delivery resumed. A later reload should
   not re-present A/B once their receipts have been recorded.

This exercises disconnected-presenter buffering, persistence across a real window
reload, replay, receipts, and continued delivery. Pause deliberately simulates an
unavailable presenter while keeping the HTTP producer available. A real SSH/network
disconnect has the same acceptance boundary: only requests that reach a running
Router and receive queue acceptance can be recovered.

#### Check delivery state and retries

From a fresh Bash terminal in the originating window (with its environment
variables set), inspect presenter connectivity without printing the bearer token:

```sh
curl --silent --show-error --noproxy '*' \
  "http://127.0.0.1:${REMOTE_NOTIFIER_PORT}/delivery" \
  -H "Authorization: Bearer ${REMOTE_NOTIFIER_TOKEN}"
```

Expect `presenterConnected: false` while paused, then `true` after resuming, and
eventually `pending: 0` once this route's eligible queue drains. `routeId` scopes
the outbox and `receiverSessionId` changes when the UI extension host restarts.
The session file and environment credentials are private; do not include them in
issue reports. The endpoint needs bearer authentication; `/health` does not.

For an HTTP retry test, choose a fresh `notif_` key with 16 lowercase hex digits
and POST the same request twice using that key as `idempotency_key`. Both successful
responses return the same ID, and the local presenter should run only once. Reusing
the key for a different message still refers to the first accepted notification;
use a new key for each new event. Use the current window's credentials on both
attempts, or the optional Codex hook's same-route endpoint recovery.

#### Test stale Routers and multiple windows

Keep another workspace/window open during the steps above and verify it receives
none of the paused test alerts. Outboxes use the desktop machine identity plus
the saved workspace-file path, or the sorted folder list when there is no workspace
file. Different execution hosts store their outboxes separately. Reopen the same
workspace definition to recover its queue; a different workspace file/client
identity is a different route. If two live windows have the same route, each can
deliver its own producer's notifications, but orphan recovery waits until only
one receiver session remains eligible.

Stale processes do not need to be terminated. When an upgraded old Router survives
a disconnect, requests still reaching its old HTTP endpoint are saved in the
shared route outbox and a newly connected Router can drain them. If that old HTTP
server exited, clients must reconnect to a live endpoint; an exited server cannot
accept a request. Do not intentionally leave unrelated extension hosts running
to manufacture this condition. The deterministic regression test uses two real
on-disk outbox instances, keeps the old producer alive, expires its receiver
heartbeat, and proves the new receiver drains both existing and later entries:

```sh
npx vitest run packages/router/test/integration/reliable-delivery.test.ts
```

That suite also covers an abandoned claim, lost acknowledgements, receiver reload,
concurrent producers/duplicates, expired leases, rate-limit retries, ambiguous live
windows, full/expired/corrupt queues, oversized records, and an RPC that never
responds. It does not post OS notifications. Native banners and click routing need
the manual check above on each desktop platform being supported.

If alerts remain queued after resuming, check both extensions' Output channels,
confirm both sides were upgraded, inspect `/delivery` instead of just `/health`,
and close duplicate test windows with the same route if recovery is ambiguous.
If a request fails before queue acceptance, fix its endpoint/authentication or full
outbox first; there is no saved notification to replay yet.

## Configuration

### Router Settings (workspace host)

| Setting                                     | Default       | Description                                 |
| ------------------------------------------- | ------------- | ------------------------------------------- |
| `remoteNotifier.enabled`                    | `true`        | Enable/disable the notification server      |
| `remoteNotifier.port`                       | `0`           | Fixed port for the server (0 = auto-assign) |
| `remoteNotifier.maxBodySize`                | `65536`       | Maximum request body size in bytes          |
| `remoteNotifier.notificationLevel`          | `information` | Default level when not specified in request |
| `remoteNotifier.showTimestamp`              | `false`       | Prepend timestamp to notification messages  |
| `remoteNotifier.maxPendingNotifications`    | `1000`        | Pending outbox capacity (1–10,000)          |
| `remoteNotifier.notificationRetentionHours` | `24`          | Pending retention (0.1–168 hours)           |

### Presenter Settings (local machine)

| Setting                                  | Default       | Description                                                                                                     |
| ---------------------------------------- | ------------- | --------------------------------------------------------------------------------------------------------------- |
| `remoteNotifier.systemNotifications`     | `auto`        | `auto` (OS notification when unfocused, VS Code toast when focused), `always`, or `never`                       |
| `remoteNotifier.notificationIcon`        | `transparent` | Default icon style: `transparent` or `dark` (black background)                                                  |
| `remoteNotifier.notificationSound`       | `true`        | Play a sound when showing system-level notifications                                                            |
| `remoteNotifier.notificationSoundPath`   | `""`          | Path to a custom sound file. If empty, uses default notification cue.                                           |
| `remoteNotifier.notificationSoundPlayer` | `""`          | Optional: Command to play sound (e.g. `mpg123 ${file}`). If empty, the extension auto-detects available player. |
| `remoteNotifier.soundMappings`           | `{}`          | Map sound key names to file paths for system notifications (e.g. `{ "success": "/path/to/cheer.wav" }`)         |
| `remoteNotifier.iconMappings`            | `{}`          | Map icon key names to file paths for system notifications (e.g. `{ "claude": "/path/to/icon.png" }`)            |

## Commands

| Command                                                                   | Extension | Description                                                        |
| ------------------------------------------------------------------------- | --------- | ------------------------------------------------------------------ |
| Remote Notifier: Test VS Code notifications                               | Main      | Triggers a in-app test notification (toast)                        |
| Remote Notifier: Test system notifications                                | Main      | Triggers a system-level test notification                          |
| Remote Notifier: Pause notification delivery                              | Main      | Keeps new Router notifications queued for this workspace           |
| Remote Notifier: Resume notification delivery                             | Main      | Resumes gradual replay of the workspace's pending queue            |
| Remote Notifier: Reset auto-install router extension ignored workspaces   | Main      | Resets all saved 'Do not ask me again' router installation answers |
| Remote Notifier: Auto-configure notifications in current workspace for... | Router    | Set up notification hooks for supported tools (e.g. Claude Code)   |
| Remote Notifier: Install code-notify command in current workspace         | Router    | Install the `code-notify` CLI to your PATH                         |
| Remote Notifier: Show Session Info                                        | Router    | Display URL and masked token                                       |
| Remote Notifier: Copy Notify Command                                      | Router    | Copy a curl example to clipboard                                   |
| Remote Notifier: Regenerate Token                                         | Router    | Generate a new auth token                                          |

## Security

- HTTP server binds to `127.0.0.1` only (loopback, not network-accessible)
- 256-bit random bearer token for authentication
- Session file created with `0600` permissions (Unix)
- Request body size limited to prevent memory exhaustion
- Rate limiting: max 5 notifications per 15 seconds

## Development

### Prerequisites

- Node.js 20+
- npm 10+
- VS Code 1.128+ for the main extension (1.85+ for the Router)

### Setup

```bash
git clone https://github.com/ripper37/remote-notifier.git
cd remote-notifier
npm install
```

### Build

```bash
npm run format      # format code
npm run lint        # eslint
npm run build       # build all packages
npm test            # unit + integration + e2e
```

### Package

```bash
npm run package     # builds + packages .vsix for both extensions
```

Output:

- `packages/main/remote-notifier-x.y.z.vsix`
- `packages/router/remote-notifier-router-x.y.z.vsix`

### Project Structure

```
packages/
  main/       Main extension (notification display, OS notifications, Router extension installation, rate limiting)
  router/     Workspace extension (HTTP server, auth, session management, script & configs installer)
shared/       Shared TypeScript types and constants
test/e2e/     End-to-end tests (e.g. for the code-notify helper)
assets/       Extension icons, bundled sound cue
```

## License

[MIT](LICENSE)
