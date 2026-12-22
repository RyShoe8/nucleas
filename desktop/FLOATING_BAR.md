# Floating desktop bar

The native shell starts `floating-bar.cjs` instead of the Explorer/taskbar attachment. Existing authentication, app windows, updater, and per-user Needs You feed are reused. The office scene is unchanged.

## Gestures

- Needs You: click for the review queue and email-summary interval settings. A new notification appears beside the bar for nine seconds without focus; clicking opens its exact work item. Bursts are grouped. Account changes/resolved items clear stale previews.
- Ask: click for chat; short right-click starts listening without opening the Ask panel (a hidden Ask page listens, the Ask bubble shows a brass ring while it listens or works, results appear beside the bar, and the page only appears when a command needs a confirmation; an Ask window already on screen listens in place); hold right-click for 700 ms to toggle local wake-word listening. Holding never also starts a one-off voice request.
- Office: click to open/focus the shared office.
- Comms: click for communication; right-click for the team spaces, Needs you, Work, Meetings, Companies, screenshot, recorder, recent captures and the shared creative-tools catalog. Meetings opens in its own window, so opening Comms never disturbs a call.
- Minimized windows: click restores the original window/context; right-click closes it. No server responsibility is cancelled. Ask text drafts are user-scoped and retained; saved content remains in the existing application storage. Unsaved edits in other tools follow those tools' existing save behavior.
- Hover or keyboard focus for one second reveals each bubble's instructions. Buttons use scalable, two-tone icons: an attention inbox, AI chat bubble, office building and conversation bubbles.
- Drag gaps to move. Drag either end handle at least 60 pixels predominantly across the current axis to rotate, or double-click a handle. Keyboard users can focus either handle and press Enter or Space to rotate. The layout is previewed while dragging. Each end has a dotted grip that lights up while held; when the orientation flips, the capsule folds into the grabbed end and the bubbles spin a quarter turn into place (about 0.4 s, skipped when Windows animations are turned off).

Microphone consent offers **Remember on this Windows profile**. Explicit audio-only approval is persisted locally, shared by Nucleas app windows and restored on restart. It applies only to the exact Nucleas origin; camera or combined audio/video requests still ask separately. Concurrent microphone requests share one prompt. The tray menu's **Forget microphone approval** clears the remembered grant and asks again on the next request; it does not stop an already active recording. Windows microphone privacy settings still apply.

Positions are stored by monitor arrangement, geometry and scaling. Disconnected displays cannot strand the bar. All minimized windows remain accessible; overflow scrolls only when physical screen space is exhausted. Closing Office does not close the bar.

The tray provides show/hide, always-on-top, quiet notification previews, updates and quit. Windows+N is attempted; Ctrl+Alt+N is registered when Windows refuses it. Alt+Space still opens Office. Fullscreen foreground apps temporarily hide the bar and its previews. The fullscreen observer listens for native window events rather than polling all windows.

## Voice and resources

Wake listening starts off for each application session. It uses an installed English Windows System.Speech recognizer and a small, fixed Nucleas/Nucleus grammar. No microphone stream goes to a cloud provider for wake detection. Missing speech language or microphone access produces a visible error. The packaged PowerShell script is unpacked from ASAR. Disable/quit terminates its process.

The recognizer pauses while voice commands or Nucleas speech output are active. After detecting the word, Ask is restored and the existing voice pipeline handles the request; that pipeline's configured model costs and permissions still apply. Pending requests survive Ask loading/sign-in. All native IPC validates the sender, top-level frame and exact local page or authenticated module.

The bar has no idle animation loop or shell layout polling. Its own renderer receives window/attention updates. Drag updates are frame-limited. Existing minimized-window freezing is retained; closed windows release their renderer. Notification panels are short-lived and disposed. The Windows fullscreen observer is separate from the opt-in speech recognizer.

## Verification

`npm --prefix desktop test` covers routing, IPC isolation, monitor bounds, gesture thresholds, local wake lifecycle, notification privacy, fullscreen/quiet suppression and existing window/update behavior.

`node desktop/scripts/native.cjs` builds the native helpers. Run Electron with `desktop/scripts/floating-smoke.cjs` for an isolated native renderer test, without production sessions or network requests. It checks bubble fit, click routing and short/held right-click separation, and saves `desktop/release/floating-preview.png`.

Real microphone recognition quality depends on the user's Windows speech language/device and still needs a spoken test on their machine. Multi-monitor hardware transitions and fullscreen games also warrant installed-client acceptance checks. The source change does not itself publish an installer.
