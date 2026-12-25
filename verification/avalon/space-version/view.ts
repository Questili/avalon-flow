type Value = string | number | boolean | Value[] | { [key: string]: Value };
type Vars = Record<string, Value>;

export const title = "Life of a Space's version: check, card, swap, archive and offline writes";

export const guide =
  "An owner drafts a Space (v1 or v2 with different rules), runs a background check, reviews a one- or two-step publish card with an example question, and taps to swap it live. Meanwhile, live records are written, a second owner may publish another Space or race on the same tap, an owner may go back to an earlier version, pause, archive and bring the Space back, the server may crash and restart (possibly on a newer engine), and two offline devices may queue conflicting edits and retry lost replies. Red boxes are where a promise breaks.";

export const rules: Record<string, string> = {
  NeverLiveWithoutPass:
    "A Space never goes live without a passing full check of that exact draft, beside Spaces and engine (or a bring-back of a previously passed version whose beside Spaces and engine still match).",
  OneLiveVersion:
    "At most one version is live at a time, never live and archived at once, and every published version stays immutable.",
  StaleTapChangesNothing:
    "A stale tap (edited draft, another owner published first, engine upgraded, or a second owner racing on the same tap) changes nothing.",
  RecordsFitLiveRules:
    "No write is applied under rules it was not checked against, and no upgrade, go-back or bring-back goes live while live records break its rules.",
  NoWriteLostOrDoubled:
    "No acknowledged write is lost across crashes or swaps, a late offline device never silently overwrites a newer revision, and a retried request is applied at most once (even across pause).",
  CardSurvivesFailedTap:
    "If the publish transaction refuses or crashes before committing, the publish card is not left marked tapped and hidden.",
  NewerCheckNotClobbered:
    "A slow background check started against an older company definition never overwrites a newer check or wipes an active publish card.",
  AlwaysRecovers: "After any crash, the server comes back up with durable state intact.",
  RunningCheckEnds: "No background check stays stuck forever.",
};

export const variants = [
  {
    name: "upgrade-skips-holds",
    breaks: "RecordsFitLiveRules",
    what: "ordinary v1->v2 upgrade publishes with holds=false (real bug in build.ts:539), leaving live records violating v2's rules",
  },
  {
    name: "bringback-was-includes-away",
    breaks: "RecordsFitLiveRules",
    what: "bring-back runs brokenRules with was including the archived Space (real bug in SqlSpaceStore.ts:554-567), subtracting records broken while archived",
  },
  {
    name: "tap-marks-before-publish",
    breaks: "CardSurvivesFailedTap",
    what: "publish saves draft.asked.tapped before store.publish commits (real bug in build.ts:515), hiding the card when publish fails or crashes",
  },
  {
    name: "stale-check-overwrites",
    breaks: "NewerCheckNotClobbered",
    what: "a slow check from an older definition saves over the same draft rev (real bug in build.ts:318-334), overwriting a newer check and wiping its card",
  },
  {
    name: "pause-before-dedupe",
    breaks: "NoWriteLostOrDoubled",
    what: "paused is checked before avalon_engine_requests dedupe (real bug in SpaceEngine.ts:231), falsely refusing a retry and letting the client double-apply after resume",
  },
  {
    name: "publish-without-pass",
    breaks: "NeverLiveWithoutPass",
    what: "a draft can be asked/published from a failed, unfinished or missing check",
  },
  {
    name: "stale-tap-publishes",
    breaks: "StaleTapChangesNothing",
    what: "a stale publish card still swaps live without checking over == definition",
  },
  {
    name: "write-without-rev-check",
    breaks: "NoWriteLostOrDoubled",
    what: "a late offline edit skips cmd.rev comparison and silently overwrites a newer revision",
  },
  {
    name: "write-checked-on-old-version",
    breaks: "RecordsFitLiveRules",
    what: "a write is checked against v1 outside the write transaction and commits after v2 swaps in",
  },
  {
    name: "bringback-stale-beside",
    breaks: "NeverLiveWithoutPass",
    what: "bring-back takes the fast path even after another Space or the engine changed",
  },
  {
    name: "check-ignores-engine",
    breaks: "NeverLiveWithoutPass",
    what: "a passing check from an older engine version is still accepted after an engine upgrade",
  },
  {
    name: "crash-loses-committed-write",
    breaks: "NoWriteLostOrDoubled",
    what: "committed record writes are kept only in memory and lost on a crash",
  },
  {
    name: "wrong-answer-publishes",
    breaks: "NeverLiveWithoutPass",
    what: "tapping a publish card with the wrong answer to its example question still publishes",
  },
  {
    name: "second-owner-double-swap",
    breaks: "StaleTapChangesNothing",
    what: "two owners tapping the same card both commit without over == definition fencing",
  },
  {
    name: "restore-skips-fits",
    breaks: "RecordsFitLiveRules",
    what: "going back goes live without looking at records written while its check ran",
  },
  {
    name: "restore-over-moved-live",
    breaks: "StaleTapChangesNothing",
    what: "going back goes live although what was live when the owner tapped no longer is",
  },
  {
    name: "restore-ignores-beside",
    breaks: "NeverLiveWithoutPass",
    what: "going back uses a pass from beside another Space that changed while its check ran",
  },
  {
    name: "restore-ignores-check",
    breaks: "NeverLiveWithoutPass",
    what: "going back goes live although its check failed or never finished",
  },
  {
    name: "restore-outlives-engine",
    breaks: "NeverLiveWithoutPass",
    what: "going back outlasts a restart onto a newer engine and goes live on the older one's pass",
  },
];

export const chartConstants = {
  MaxVer: "2",
  MaxRev: "1",
  MaxDef: "3",
  Troubles: "1",
};

export const bounds = {
  wide: { MaxVer: "3", MaxRev: "3", MaxDef: "4", Troubles: "2" },
};

const recOf = (v: Value | undefined) =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? v : {};

export const state = (vars: Vars) => {
  const up = vars["up"] === true ? `up(eng ${String(vars["eng"])})` : "DOWN";
  const live =
    Number(vars["liveVer"]) > 0
      ? `live v${String(vars["liveVer"])}${vars["paused"] === true ? " paused" : ""}`
      : Number(vars["archVer"]) > 0
        ? `archived v${String(vars["archVer"])}`
        : "unborn";
  const draft =
    Number(vars["draftRev"]) > 0
      ? `draft r${String(vars["draftRev"])}(${String(vars["draftBody"])}${Number(vars["draftBack"]) > 0 ? ` back v${String(vars["draftBack"])}` : ""})`
      : "no draft";
  const chk = recOf(vars["chk"]);
  const cardRec = recOf(vars["card"]);
  const card =
    cardRec["active"] === true
      ? `card ${String(cardRec["tapped"])}/${String(cardRec["need"])}`
      : "no card";
  const rec = `rec=${String(vars["recVal"])}@${String(vars["recRev"])}${vars["linkedOk"] === true ? "" : " linkBad"}`;
  return `${up} def=${String(vars["defNum"])} ${live} | ${draft} chk=${String(chk["res"])} ${card} | ${rec}`;
};

export const step = (action: string, _from: Vars, to: Vars) => {
  const chk = recOf(to["chk"]);
  const cardRec = recOf(to["card"]);
  switch (action) {
    case "DraftSave":
      return `Owner drafts ${String(to["draftBody"])} (rev ${String(to["draftRev"])})`;
    case "GoBackDraft":
      return `Owner drafts going back to v${String(to["draftBack"])}`;
    case "CheckStart":
      return `Background check starts (def ${String(to["defNum"])})`;
    case "CheckFinish":
      return `Check finishes (${String(chk["res"])})`;
    case "AskToPublish":
      return `Host shows ${String(cardRec["need"])}-step publish card`;
    case "TapFirstCard":
      return "Owner taps card 1 of 2";
    case "TapFinalCard":
      return Number(to["liveVer"]) > 0
        ? `Owner taps final card -> live v${String(to["liveVer"])}`
        : "Owner taps final card";
    case "RestoreTap":
      return `Owner taps going back to v${String(recOf(to["restoring"])["ver"])}`;
    case "RestoreEnds":
      return recOf(to["restoring"])["has"] === true
        ? "Another Space changed, so going back is checked again"
        : Number(_from["liveVer"]) === Number(to["liveVer"])
          ? "Going back stops, nothing changed"
          : `Went back -> live v${String(to["liveVer"])}`;
    case "FinishPendingTap":
      return "Pending tap runs store.publish";
    case "TapStaleCard":
      return "Owner taps a stale card from chat";
    case "SecondOwnerPublishOther":
      return `Second owner publishes other Space (def ${String(to["defNum"])})`;
    case "TogglePause":
      return to["paused"] === true ? "Owner pauses Space" : "Owner resumes Space";
    case "Archive":
      return `Owner archives v${String(to["archVer"])}`;
    case "BringBackFast":
      return `Owner brings back v${String(to["liveVer"])} directly`;
    case "BringBackAsDraft":
      return "Bring-back falls back to draft (beside/engine changed)";
    case "LinkedRecordChange":
      return `Linked Space record changes (linkedOk=${String(to["linkedOk"])})`;
    case "DeviceQueueOffline":
      return "Offline device queues an edit";
    case "DeviceDeliver":
      return "Offline device delivers queued write";
    case "FinishInflightWrite":
      return "Unfenced in-flight write commits";
    case "DeviceRetryAfterRefusal":
      return "Device mints new requestId after refusal";
    case "Crash":
      return "Server crashes";
    case "Recover":
      return `Server restarts on engine ${String(to["eng"])}`;
    default:
      return action;
  }
};

const listOf = (v: Value | undefined): Value[] => (Array.isArray(v) ? v : []);
const arrAt = (v: Value | undefined, index: number): Value | undefined =>
  Array.isArray(v)
    ? v[index]
    : typeof v === "object" && v !== null
      ? v[String(index + 1)]
      : undefined;

export const charts = [
  {
    title: "Draft, check, card and live Space",
    guide:
      "Each box is where the Space stands from draft to live, paused or archived. Stale taps and unfitting swaps draw no arrow because they change nothing.",
    state: (vars: Vars) => {
      if (Number(vars["liveVer"]) > 0) return vars["paused"] === true ? "Live (paused)" : "Live";
      if (Number(vars["archVer"]) > 0) return "Archived";
      const card = recOf(vars["card"]);
      if (card["active"] === true)
        return Number(card["tapped"]) > 0 ? "Card 1 of 2 tapped" : "Publish card shown";
      const chk = recOf(vars["chk"]);
      if (chk["res"] === "passed") return "Check passed";
      if (chk["res"] === "bad") return "Check failed";
      if (listOf(vars["running"]).length > 0) return "Checking";
      return Number(vars["draftRev"]) > 0 ? "Draft saved" : "Not built yet";
    },
    step: (action: string, from: Vars, to: Vars) => {
      switch (action) {
        case "DraftSave":
          return "Save draft";
        case "GoBackDraft":
        case "BringBackAsDraft":
          return "Draft earlier version";
        case "CheckStart":
          return "Start check";
        case "CheckFinish":
          return recOf(to["chk"])["res"] === "passed" ? "Check passes" : "Check fails";
        case "AskToPublish":
          return "Show publish card";
        case "TapFirstCard":
          return "Tap card 1 of 2";
        case "TapFinalCard":
          return "Tap publish";
        case "TogglePause":
          return to["paused"] === true ? "Pause" : "Resume";
        case "Archive":
          return "Archive";
        case "BringBackFast":
          return "Bring back directly";
        case "SecondOwnerPublishOther":
          return "Other Space published";
        case "Crash":
          return listOf(from["running"]).length > 0 ? "Crash stops check" : null;
        default:
          return null;
      }
    },
  },
  {
    title: "Offline device writes and retries",
    guide:
      "Each box is where Device 1's queued offline edit stands. Retrying an already-committed requestId returns done even if the Space was paused meanwhile.",
    state: (vars: Vars) => {
      const st = String(arrAt(vars["devSt"], 0) ?? "idle");
      const req = Number(arrAt(vars["devReq"], 0) ?? 0);
      const committed = listOf(vars["reqTable"]).includes(req);
      if (st === "pending" && committed) return "Committed (reply lost)";
      if (st === "pending") return "Queued offline";
      if (st === "acked") return "Confirmed";
      if (st === "refused") return "Refused";
      return "Idle";
    },
    step: (action: string, _from: Vars, to: Vars) => {
      switch (action) {
        case "DeviceQueueOffline":
          return "Queue offline edit";
        case "DeviceDeliver":
          return String(arrAt(to["devSt"], 0)) === "acked"
            ? "Deliver (acked)"
            : String(arrAt(to["devSt"], 0)) === "refused"
              ? "Deliver (refused)"
              : "Commit (reply lost)";
        case "DeviceRetryAfterRefusal":
          return "Retry after refusal";
        default:
          return null;
      }
    },
  },
];
