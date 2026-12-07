import type { Role, Surface } from "../types.ts";
import { roles, type Build, type InventoryEntry } from "./model.ts";

type State = readonly [id: string, state: string, label: string, anchor: string, cause: string];
const W = "apps/web/src/";
const P = "apps/mobile/src/";
const D = "apps/desktop/src/";
const owner = ["owner"] as const;
const team = ["co-owner", "lead", "teammate"] as const;
const ownerLevel = ["owner", "co-owner"] as const;

export function boundaryStates(read: (path: string) => string | undefined): InventoryEntry[] {
  const out: InventoryEntry[] = [];
  function group(
    options: {
      surface: Surface;
      screen: string;
      reach: string;
      file: string;
      roles: readonly Role[];
      roleEvidence: string;
      prerequisite: string;
      builds?: readonly Build[];
      platform?: InventoryEntry["platform"];
    },
    states: readonly State[],
  ) {
    const lines = read(options.file)?.split("\n") ?? [];
    const build =
      options.builds ??
      (options.surface === "web"
        ? ["web-kin-only", "web-full", "desktop"]
        : options.surface === "phone"
          ? ["phone-kin-only"]
          : ["desktop"]);
    for (const [id, state, label, anchor, cause] of states) {
      const matches = lines.flatMap((line, i) => (line.includes(anchor) ? [i + 1] : []));
      if (matches.length !== 1)
        throw new Error(
          `Expected one boundary anchor for ${id} in ${options.file}: ${anchor} (${matches.length})`,
        );
      out.push({
        id: options.surface + "." + id,
        screen: options.screen,
        reach: options.reach,
        surface: options.surface,
        roles: options.roles,
        roleEvidence: options.roleEvidence,
        prerequisite: options.prerequisite,
        builds: build,
        product: "avalon-flow",
        state,
        label,
        cause,
        source: `${options.file}:${matches[0]}`,
        ...(options.platform ? { platform: options.platform } : {}),
      });
    }
  }
  group(
    {
      surface: "web",
      screen: "Join your team",
      reach: "Open an Avalon Flow teammate invitation",
      file: W + "routes/kin.invite.tsx",
      roles: team,
      roleEvidence:
        "Invite creates a scoped teammate session; it does not pair a host-owner device.",
      builds: ["web-kin-only"],
      prerequisite:
        "Invented invite and isolated HTTP response control; use a fresh browser origin.",
    },
    [
      [
        "join-invite-link.http-expired",
        "refused:expired",
        "This invite link no longer works",
        'step === "spent"',
        "Open a used or expired link; real join HTTP outcome maps to spent.",
      ],
      [
        "join-invite-link.http-stalled",
        "pending:join",
        "Continue in the browser is disabled while joining",
        "setStep(await joinHere(window.location.href));",
        "Click Continue in the browser; stall the invite acceptance HTTP response.",
      ],
      [
        "join-invite-link.http-unreachable",
        "failed:unreachable",
        "Can't open this join link; Try again",
        "? kinJoinUnreachable",
        "Reject or time out the host probe before joining; keep the client online.",
      ],
      [
        "join-invite-link.app-handoff",
        "status:app-handoff",
        "The invite still works after trying to open the app",
        "{triedApp ? (",
        "Tap Open in the app on a link with an app scheme; do not accept it in the browser yet.",
      ],
    ],
  );
  group(
    {
      surface: "web",
      screen: "Browser access ended",
      reach: "Open /pair after the host revokes a previously joined browser",
      file: W + "kin/KinAccessEndedGate.tsx",
      roles: team,
      roleEvidence: "Gate requires the prior teammate marker and a requires-auth state.",
      builds: ["web-kin-only"],
      prerequisite:
        "Paired teammate browser; revoke with a second authenticated session, retain its marker, then use a fresh invite for recovery.",
    },
    [
      [
        "access-ended-gate.revoked-http-session",
        "refused:revoked",
        "Access ended, before the pairing form",
        "<StandalonePageHeader title={title}",
        "Revoked session fails the HTTP auth gate; no pairing token is present.",
      ],
      [
        "access-ended-gate.token-fallback",
        "ready:pair",
        "Pairing form after choosing to use a token",
        "if (!ended || pairAnyway)",
        "Click Pair with a token instead on the access-ended notice.",
      ],
    ],
  );
  group(
    {
      surface: "web",
      screen: "Invoice document preview",
      reach: "Money → invoice → preview the document",
      file: W + "kin/KinInvoice.tsx",
      roles: ownerLevel,
      roleEvidence:
        "Invoice document action is behind the invoice command permission on the Money screen.",
      prerequisite:
        "Invented invoice and template, a valid preview RPC result, and a browser with an enabled PDF renderer.",
    },
    [
      [
        "invoice-actions-result.pdf-paint",
        "ready:document",
        "Invoice pages painted inside the preview",
        "src={shown.url}",
        "kin.docs.render returns a preview file with PDF bytes; verify that its local blob paints, not just the iframe or toolbar.",
      ],
      [
        "invoice-actions-result.pdf-preview-missing",
        "failed:document",
        "Invoice preview failed",
        "{KIN_INVOICES.previewFailed}",
        "kin.docs.render succeeds but answers with no preview files; the invoice dialog shows its preview failure.",
      ],
      [
        "invoice-actions-result.pdf-preview-wait",
        "loading:document",
        "Preparing the preview",
        "{KIN_INVOICES.previewing}",
        "Hold the kin.docs.render response while the preview action remains busy; the preview uses a local blob, not a second HTTP fetch.",
      ],
    ],
  );
  group(
    {
      surface: "web",
      screen: "Chat composer",
      reach: "Open a chat and attach an invented file",
      file: W + "kin/KinChatView.tsx",
      roles,
      roleEvidence:
        "An open chat with send permission; requires that the fixture grant this person access to that chat.",
      prerequisite:
        "Prepare the file or persisted draft through the UI; use isolated attachment HTTP failure/latency.",
    },
    [
      [
        "chat-composer.http-upload-in-flight",
        "pending:upload",
        "Send waits for the attachment upload",
        "const settled = await files.settle();",
        "Start an upload and keep the attachment's HTTP request pending; Send waits on files.settle.",
      ],
      [
        "chat-composer.http-upload-truncated",
        "failed:upload",
        "The draft stays when an upload fails",
        'if (settled._tag === "blocked")',
        "Truncate the attachment HTTP upload and verify typed draft text survives; no message is sent.",
      ],
      [
        "chat-composer.restored-draft",
        "ready:draft-restored",
        "Unsent draft comes back when the chat reopens",
        "const atom = kinDraftAtom(draftKey);",
        "Type without sending; leave and reopen the same chat with its preserved per-chat draft.",
      ],
    ],
  );
  group(
    {
      surface: "web",
      screen: "Chat list connectivity",
      reach: "Open the chat list with no cached answer",
      file: W + "kin/KinChatList.tsx",
      roles,
      roleEvidence: "Shared chat list; all joined personas can lose their own transport.",
      prerequisite:
        "Warm and cold client profiles separately, with browser network emulation distinct from server faults.",
    },
    [
      [
        "connection.device-offline",
        "offline:browser",
        "The browser has gone offline",
        'const copy = state._tag === "offline"',
        "Flip navigator.onLine before an answer exists; this drives the supervisor's device reachability input, not an HTTP 503.",
      ],
      [
        "connection.silent-socket-cached",
        "reconnecting:cached",
        "The stale chat list stays visible while trying to reconnect",
        "const stale = state.offline",
        "Load the chat list first, then stall inbound socket packets without immediately closing; wait for the supervisor to detect loss.",
      ],
    ],
  );
  group(
    {
      surface: "web",
      screen: "Today in Avalon Flow",
      reach: "/kin in a wide browser, no chat selected",
      file: W + "kin/KinToday.tsx",
      roles,
      roleEvidence: "Uses the current viewer's directory identity when reading due tasks.",
      prerequisite:
        "Wide client with work access; fixture tasks must be assigned or shared appropriately.",
    },
    [
      [
        "today.active",
        "ready:today",
        "What needs you today",
        "<KinNeedsYou",
        "kin.work.subscribe is ready and the due-task read supplies the viewer's visible work.",
      ],
      [
        "today.fallback",
        "loading:today",
        "The default start pane when the viewer cannot read Work",
        'if (state._tag === "refused" && state.device !== true) return props.fallback;',
        "Refuse kin.work.subscribe for the viewer while the wide home pane is visible.",
      ],
    ],
  );
  group(
    {
      surface: "phone",
      screen: "Task dates",
      reach: "Home → Tasks → a task with a due date",
      file: "packages/client-runtime/src/kin/kinWork.ts",
      roles,
      roleEvidence: "Task-list reach is scoped to the viewer's accessible work.",
      prerequisite:
        "A shared or assigned due task, explicit time zone, and client and server clocks crossing local midnight together.",
    },
    [
      [
        "tasks.due-today",
        "status:due-today",
        "Due today",
        'today: "Due today"',
        "kin.work.list returns the visible task due today in the active date policy.",
      ],
      [
        "tasks.cross-midnight",
        "status:late-after-midnight",
        "Due today changes to Late at local midnight",
        "export type KinWorkMark",
        "Keep the task open across midnight and advance both the host's local work day and device time; verify Late on the actual row.",
      ],
    ],
  );
  group(
    {
      surface: "phone",
      screen: "Scheduled item",
      reach: "Scheduled → an item with a repeating local time",
      file: P + "features/chats/KinScheduledScreen.tsx",
      roles,
      roleEvidence: "The Scheduled item must be within the viewer's read reach.",
      prerequisite:
        "A repeated schedule in a time zone with DST, coordinated host clock, phone clock and locale; needs native evidence.",
    },
    [
      [
        "scheduled-item.dst-next",
        "status:dst-next",
        "Next run after the daylight-saving change",
        "[m(KIN_SCHEDULED.next), when.text, when.full]",
        "kin.scheduled.get returns the repeat's computed next occurrence; cross a DST gap/fold and verify local Next run.",
      ],
    ],
  );
  group(
    {
      surface: "phone",
      screen: "Join with a camera",
      reach: "Join a team → Scan",
      file: P + "features/chats/KinJoinScreen.tsx",
      roles: team,
      roleEvidence:
        "The join flow consumes a teammate invitation rather than pairing an owner device.",
      prerequisite:
        "Individual isolated phone/device with controlled OS camera grant; no device action is executed by the catalogue.",
    },
    [
      [
        "join.os-camera-prompt",
        "dialog:camera-permission",
        "The OS asks to allow camera access",
        "const permission = await requestCameraPermission();",
        "Reset the camera grant, then tap Scan; the OS permission sheet, not a simulated RPC, is expected.",
      ],
      [
        "join.os-camera-granted",
        "ready:scanner",
        "The join scanner is active after permission is granted",
        "cameraActive={scanning &&",
        "Grant camera access and leave the join screen focused with Scan active.",
      ],
    ],
  );
  group(
    {
      surface: "phone",
      screen: "Chat opening from a notification",
      reach: "Tap an Avalon Flow chat notification",
      file: P + "features/chats/notifications/installKinNotifications.ts",
      roles,
      roleEvidence:
        "Push opens the addressed chat only inside the visible joined environment; all four personas can be recipients.",
      prerequisite:
        "Fixture push with an attributed chat/host and matched access; a genuinely stopped app for the cold case.",
    },
    [
      [
        "notification.tap-cold",
        "status:cold-open",
        "A notification opens its chat from a stopped app",
        "const coldStart = Notifications.getLastNotificationResponse();",
        "Deliver a fixture notification, end the app, then tap it to open via the initial link path.",
      ],
      [
        "notification.tap-foreground",
        "status:foreground-open",
        "A notification opens its chat from an already running app",
        "Notifications.addNotificationResponseReceivedListener(handleResponse)",
        "While the app is running on another route, select the fixture notification and verify the live navigation target.",
      ],
    ],
  );
  group(
    {
      surface: "phone",
      screen: "Share into bills",
      reach: "Share a photo or PDF from the OS share sheet to Avalon Flow",
      file: P + "features/chats/KinBills.tsx",
      roles: ownerLevel,
      roleEvidence: "Requires reach to bill intake and the receiving bill-reading agent.",
      prerequisite:
        "Native share extension/picker and invented PDF/photo, not a direct link to the destination.",
    },
    [
      [
        "bills-add.os-share-prepare",
        "pending:share-in",
        "A shared file is prepared for the bill-reading chat",
        "const taken = shared === null",
        "Accept the OS share and hold local image/PDF import before the destination chat opens.",
      ],
      [
        "bills-add.os-share-rejected",
        "failed:share-in",
        "The shared file can't be used",
        "const refused = kinBillFileRefusal",
        "Share an intentionally unsupported invented file and observe the refusal in the destination flow.",
      ],
    ],
  );
  group(
    {
      surface: "phone",
      screen: "Chat composer after resuming Android",
      reach: "Open a chat, focus the composer, background then resume",
      file: P + "features/chats/KinChatScreen.tsx",
      roles,
      roleEvidence: "Open a chat with the viewer's send permission.",
      platform: "android",
      prerequisite:
        "Android device/emulator with IME; independently verify the keyboard is hidden and stale height is not retained.",
    },
    [
      [
        "chat.composer.resume-stale-keyboard",
        "status:resume-keyboard",
        "Composer returns to the bottom after Android resumes",
        'if (state === "active") setKeyboardSuspect',
        "Resume with no focused editor but with a stale IME visibility event; verify no phantom keyboard gap.",
      ],
    ],
  );
  group(
    {
      surface: "phone",
      screen: "Chat composer writing direction",
      reach: "Open a chat with Arabic layout direction and mixed-direction text",
      file: P + "components/ComposerSurface.tsx",
      roles,
      roleEvidence: "Chat composer is available when the viewer can send to the chat.",
      prerequisite:
        "Native RTL layout from a locale/pseudolocale, not just right-to-left characters in an LTR pose.",
    },
    [
      [
        "chat.composer.rtl-layout",
        "status:rtl",
        "Composer affordances mirror in a right-to-left layout",
        "const isRTL = I18nManager.isRTL;",
        "Start with the OS/native app in RTL mode; use mixed-direction text and inspect compact and expanded composer slots.",
      ],
    ],
  );
  group(
    {
      surface: "phone",
      screen: "Attachment PDF viewer",
      reach: "Open a PDF attachment from chat history",
      file: P + "components/PdfPreview.android.tsx",
      roles,
      roleEvidence:
        "Shared ThreadAttachment route is retained by kinOnlyRouteNames; requester needs access to the attachment.",
      platform: "android",
      prerequisite:
        "An invented attachment with valid metadata; control the bytes separately on the isolated HTTP host.",
    },
    [
      [
        "attachment-viewer.pdf-retry-android",
        "failed:pdf",
        "Android PDF viewer offers recovery after a render failure",
        "onError={() => {",
        "Return corrupt PDF bytes to the native viewer; verify the failure and Retry rather than a blank canvas.",
      ],
    ],
  );
  group(
    {
      surface: "phone",
      screen: "Composer dictation",
      reach: "Open chat → start dictation",
      file: P + "features/voice-input/ComposerDictationControl.tsx",
      roles,
      roleEvidence: "Available in an editable composer with dictation offered on the client.",
      prerequisite:
        "Phone OS microphone access, voice-enabled test configuration and no paid transcription.",
    },
    [
      [
        "chat.composer.dictation-settings",
        "refused:microphone",
        "Dictation error offers microphone settings",
        'props.state.errorAction === "settings"',
        "Deny the permission with no in-app repeat request possible, then tap the dictation control.",
      ],
      [
        "chat.composer.dictation-active",
        "status:dictating",
        "The composer shows active dictation controls",
        "loading={!props.presentation.confirmationEnabled}",
        "Grant microphone access and start local recording; do not submit audio to a paid transcriber.",
      ],
    ],
  );
  group(
    {
      surface: "desktop",
      screen: "Avalon Flow desktop shell window",
      reach: "Open the teammate desktop shell on a disposable profile",
      file: D + "kin/KinShell.ts",
      roles: team,
      roleEvidence: "Teammate shell is launched from the scoped team profile.",
      prerequisite:
        "Real Electron shell with native chrome; OS window state cannot be emulated by a web viewport.",
    },
    [
      [
        "kin-shell.fullscreen",
        "status:fullscreen",
        "Teammate shell enters OS full screen",
        'contents.on("dom-ready", () => sendFullscreen',
        "Use native full-screen and check the renderer receives the fullscreen status and adjusts chrome.",
      ],
      [
        "kin-shell.fullscreen-exit",
        "status:windowed",
        "Escape leaves full screen and restores window chrome",
        "window.setFullScreen(false);",
        "Enter native fullscreen, then send Escape to the shell.",
      ],
      [
        "kin-shell.start-maximized",
        "status:maximized",
        "Reopened teammate window is maximized",
        "if (settings.mainWindowMaximized)",
        "Maximize, close, and reopen using the same isolated profile; saved maximized setting applies.",
      ],
    ],
  );
  group(
    {
      surface: "desktop",
      screen: "Local desktop window",
      reach: "Open local desktop against the isolated host",
      file: D + "window/DesktopWindow.ts",
      roles: owner,
      roleEvidence: "Full local desktop window uses the owner host session.",
      prerequisite: "Real Electron shell; isolated user data and OS window-manager assertions.",
    },
    [
      [
        "window.start-maximized",
        "status:maximized",
        "Local desktop reopens maximized",
        "if (persistedSettings.mainWindowMaximized)",
        "Save a maximized window in this profile and relaunch with no pending recovery.",
      ],
      [
        "window.fullscreen-restored",
        "status:windowed",
        "Desktop exits full screen during recovery",
        "window.setFullScreen(false);",
        "Exercise recovery from full-screen window and verify the windowed controls return.",
      ],
    ],
  );
  group(
    {
      surface: "phone",
      screen: "Home reached after loss of access",
      reach: "Previously paired teammate phone → Home",
      file: P + "features/chats/KinHomeScreen.tsx",
      roles: team,
      roleEvidence: "Access-ended view requires a revoked scoped teammate session.",
      prerequisite:
        "Pair, visit a shared record, revoke the session on the isolated host and rejoin with a fresh invitation.",
    },
    [
      [
        "home.access-ended-upgrade",
        "refused:revoked",
        "Access ended after the host refuses the socket upgrade",
        "return accessEnded ? (",
        "The real authenticated upgrade refuses the revoked session; the local access-ended state replaces Home's list instead of treating the refusal as radio loss.",
      ],
    ],
  );
  group(
    {
      surface: "web",
      screen: "Chat attachment preview",
      reach: "Open a chat attachment whose metadata is already available",
      file: W + "components/files/AttachmentFilePreview.tsx",
      roles,
      roleEvidence:
        "The viewer must have access to the parent chat and file independently of the byte response.",
      prerequisite:
        "Mint the real file URL using invented bytes, then use isolated HTTP controls on that URL only.",
    },
    [
      [
        "chat-attachments.http-image-missing",
        "failed:image",
        "Preview says it can't load the image",
        "onError={() => setError(gt`Unable to load image.",
        "Leave metadata and URL creation intact; return 404 or corrupt data from the image HTTP request.",
      ],
      [
        "chat-attachments.http-audio-missing",
        "failed:audio",
        "Preview says it can't load the audio",
        "onError={() => setError(gt`Unable to load audio.",
        "Leave metadata and URL creation intact; fail the audio HTTP response.",
      ],
    ],
  );
  group(
    {
      surface: "web",
      screen: "Tasks: Pulse facts",
      reach: "Tasks → Needs you, with Deal facts visible",
      file: W + "kin/KinWorkTasks.tsx",
      roles: ownerLevel,
      roleEvidence: "kinTasksDealFacts uses ownerLevel; the project data also needs to be present.",
      prerequisite:
        "An invented accessible deal with a Pulse fact that needs action; do not substitute unrelated task rows.",
    },
    [
      [
        "tasks.pulse-deal-facts",
        "ready:pulse-facts",
        "Tasks includes the deals that need attention",
        "const facts = kinTasksDealFacts",
        "kin.pulse.read returns a relevant deal fact and the Tasks view incorporates it in the Needs you count/list.",
      ],
    ],
  );
  group(
    {
      surface: "web",
      screen: "Agent model and effort picker",
      reach: "Agent settings → Model",
      file: W + "kin/KinAgentModelPicker.tsx",
      roles: ownerLevel,
      roleEvidence: "The model picker is used by owner-level agent settings and creation controls.",
      prerequisite:
        "A free fixture adapter exposing one model with an effort option and one without; changing the model need not run it.",
    },
    [
      [
        "agent-model-picker.effort",
        "ready:effort",
        "Effort advice appears below the selected model",
        "kinHasEffort(selection, entry.models) ? null",
        "Choose an offered model with effort configuration; its options govern the advice row.",
      ],
    ],
  );
  return out;
}
