> Historical implementation: replaced at runtime by [the floating desktop bar](FLOATING_BAR.md). These Explorer attachment helpers are retained for reference/tests and are not started.

# Windows taskbar bar

The installed desktop app enables a small local bar on Windows 10/11 x64/ARM64 (the current installer targets x64). Left to right: Office, an Ask field, and minimized Nucleas windows. It occupies measured unused taskbar space, with a native overflow menu when the window buttons do not fit. Very narrow or vertical taskbars show an Ask button instead of the text field. Right-click the Nucleas tray icon to disable the bar or retry a failed attachment. Office also displays connection status and a retry button.

## Implementation

- `deskband11lib@1.5.1` (MIT) hosts a sandboxed local Electron window via Win32 parenting and measures taskbar buttons using UI Automation. It does not reserve space or move Windows' buttons. Its layout engine clips the bar to the remaining gap. This is an unsupported Windows integration, not a Microsoft extension API.
- Windows 10 uses `taskbar-compat.cjs`: an independent frameless toolbar over measured free taskbar space. `native/TaskbarLayout.cs` is a small read-only geometry probe compiled with the installed .NET Framework compiler during build. It reads only the taskbar subtree, emits rectangles without app titles, and exits when the parent exits. The host converts physical pixels to DIP coordinates, follows auto-hide and display changes, and stops its probe/listeners on shutdown. Unmeasured/full taskbars use a compact quick bar above the taskbar; they never use a guessed overlay. Windows 11 also tries this mode if native attachment fails.
- Compatibility visibility is driven by out-of-process Windows shell events, backed by a cheap 100 ms rectangle check. UI Automation runs on a separate background thread, at most twice per second and normally once per 1.5 seconds while visible; verified controls are cached while hidden. A slow control scan cannot hold the bar on-screen. Partial auto-hide frames hide the bar immediately rather than moving it off-screen, and every reveal reapplies bounds and z-order. Failed/stalled probes restart with capped backoff; old-process callbacks cannot hide a recovered bar.
- No Explorer injection, shell commands, registry changes, system-wide window enumeration, or server requests from the bar. Only existing Nucleas windows may be restored. Local IPC checks both the exact window and its main-frame URL; authenticated Ask uses a separate restricted bridge.
- Window lists update on minimize, restore, close, and title events. The renderer has no animation loop or network. The host measures layout every 500 ms and polls native events every 250 ms, with high-refresh animation disabled. Unchanged window lists do not rebuild the DOM.
- Questions and the unfinished draft live in process memory. The draft survives taskbar recreation. Questions wait for sign-in, history loading, and any current answer; the main Ask window acknowledges each before sending through the existing assistant API/model routing. Queries are never added to window URLs or persisted in desktop settings. Exiting Nucleas clears unsent questions.
- Native host failure first attempts compatibility mode. A final failure removes the bar and exposes Retry and a reason in the tray/Office. Explorer/DPI/monitor changes are handled by the active controller. The existing tray and Alt+Space remain available independently.
- The installer unpacks the host DLL and Koffi native addon outside `app.asar`. The usual desktop updater delivers updates to both.

## Validation

`npm --prefix desktop test` checks input bounds, platform gating, queue acknowledgement/FIFO behavior, and restoration of the correct company window. `npm --prefix desktop run pack` builds a packaged app with the native dependencies.

`npm --prefix desktop run test:native` compiles the same observer with a test-only window target. It uses an invisible, non-activating window owned by the test process to exercise five actual Windows move/hide/reveal cycles and UI Automation measurement, asserting visibility responses within 300 ms. It never moves Explorer, changes auto-hide settings, or adds the test target to the production executable. Controller tests also exercise repeated reveals, startup visibility, partial animation frames, stale callbacks, hung scans and reconnect cleanup. These tests cover the native event path but do not replace interactive Explorer acceptance.

The Windows 10 development host has verified real taskbar geometry, helper packaging, and local toolbar Office/Ask IPC. The native-window smoke test simulated a revealed taskbar because this host uses auto-hide; real interactive auto-hide and multi-monitor acceptance remain manual checks. The application icon comes from `assets/nucleas.svg`; build generates nine ICO sizes plus PNG/tray images. Startup updates only named Nucleas shortcuts whose target matches this executable, retaining their arguments and destinations.

Windows 11 acceptance still requires a real Explorer session: type and submit (including IME); left/centered taskbars; grow pinned buttons until the bar is clipped; auto-hide/fullscreen behavior; DPI changes; monitor changes; restart Explorer; verify theme and restored window focus. The Windows 10 development host cannot establish those Windows 11 behaviors. Do not label them verified solely from a renderer preview.

Upstream: https://github.com/airtaxi/Deskband11Lib/tree/master/bindings/node
