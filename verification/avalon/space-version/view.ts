type Value = string | number | boolean | Value[] | { [key: string]: Value };
type Vars = Record<string, Value>;

export const title = "Life of a Space's version: check, card, swap, archive and offline writes";

export const guide =
  "An owner drafts a Space (v1 or v2 with different rules), runs a background check, reviews the publish card and taps to swap it live. Meanwhile records are written, removed and put back, a second owner may publish a linked Space or race on the same tap, looks change at once, an owner may go back, pause, archive, put away and bring back, the server may crash and restart (possibly on a newer engine), and two offline devices may queue conflicting edits and retry lost replies. Red boxes are where a promise breaks.";

export const rules: Record<string, string> = {
  NeverLiveWithoutPass:
    "What a Space does never goes live without a passing full check of its own: of that exact draft, over what is live, beside Spaces and engine (or a bring-back of a version that passed whose beside Spaces and engine still match).",
  OneLiveVersion:
    "At most one version is live at a time, never live and archived at once, and every published version stays immutable.",
  StaleTapChangesNothing:
    "A tap publishes only what its card says: one on an older card (edited draft, something under it went live, engine upgraded, or a second owner racing on the same tap) changes nothing.",
  RecordsFitLiveRules:
    "No write or Undo is applied under rules it was not checked against, and no upgrade, go-back or bring-back goes live while live records break its rules.",
  NoRecordOutOfSight:
    "A Space that was put away while others still use it keeps no record, so nothing is saved or put back where nobody can open it.",
  MovesComeWithSwap:
    "Records that Settings moves out of a step or choice change only in the same moment the new version goes live.",
  NoWriteLostOrDoubled:
    "No acknowledged write is lost across crashes or swaps, a late offline device never silently overwrites a newer revision, and a retried request is applied at most once (even across pause).",
  CardSurvivesFailedTap:
    "If the publish transaction refuses or crashes before committing, the publish card is not left marked tapped and hidden.",
  NewerCheckNotClobbered:
    "A slow background check started against an older company never overwrites a newer check or wipes an active publish card.",
  AlwaysRecovers: "After any crash, the server comes back up with durable state intact.",
  RunningCheckEnds: "No background check stays stuck forever.",
  WaitingCardSettles:
    "A publish card that says it is being checked again is always answered: it can be tapped again, another takes its place, or it is given up.",
};

export const variants = [
  {
    name: "upgrade-skips-holds",
    breaks: "RecordsFitLiveRules",
    what: "an ordinary v1->v2 upgrade publishes with holds=false (once in build.ts), leaving live records violating v2's rules",
  },
  {
    name: "bringback-was-includes-away",
    breaks: "RecordsFitLiveRules",
    what: "bring-back counts records broken while archived as broken before (once in SqlSpaceStore.ts)",
  },
  {
    name: "putback-skips-fit",
    breaks: "RecordsFitLiveRules",
    what: "Undo puts a removed record back at a step or with a choice the live version no longer has (found in many/putBack.ts)",
  },
  {
    name: "putback-into-sleeper",
    breaks: "NoRecordOutOfSight",
    what: "Undo puts a removed record back into a Space that was put away since (found in many/putBack.ts)",
  },
  {
    name: "sleep-ignores-new-record",
    breaks: "NoRecordOutOfSight",
    what: "a Space is put away without looking for a record again under the write lock",
  },
  {
    name: "moves-before-swap",
    breaks: "MovesComeWithSwap",
    what: "the records Settings moves are saved before the publish that needs them, which then refuses or crashes",
  },
  {
    name: "tap-marks-before-publish",
    breaks: "CardSurvivesFailedTap",
    what: "publish writes the tap on the draft before store.publish commits (once in build.ts), hiding the card when publish fails or crashes",
  },
  {
    name: "stale-check-overwrites",
    breaks: "NewerCheckNotClobbered",
    what: "a slow check of an older company saves over the same draft (once in build.ts), overwriting a newer check",
  },
  {
    name: "pause-before-dedupe",
    breaks: "NoWriteLostOrDoubled",
    what: "paused is checked before avalon_engine_requests dedupe (once in SpaceEngine.ts), falsely refusing a retry and letting the client double-apply after resume",
  },
  {
    name: "publish-without-pass",
    breaks: "NeverLiveWithoutPass",
    what: "a draft can be asked/published from a failed, unfinished or missing check",
  },
  {
    name: "kept-pass-of-another",
    breaks: "NeverLiveWithoutPass",
    what: "a kept pass answers for the same Space over another company or by another engine",
  },
  {
    name: "check-lands-on-next-draft",
    breaks: "NeverLiveWithoutPass",
    what: "a check still running when its draft was discarded passes the next draft of that Space",
  },
  {
    name: "undo-any-version",
    breaks: "NeverLiveWithoutPass",
    what: "Undo of a change of looks takes any earlier version it is sent, with no check",
  },
  {
    name: "stale-tap-publishes",
    breaks: "StaleTapChangesNothing",
    what: "a stale publish card still swaps live without checking over == definition",
  },
  {
    name: "recheck-keeps-old-words",
    breaks: "StaleTapChangesNothing",
    what: "a waiting card answers again after its check though what it says changed",
  },
  {
    name: "restart-forgets-recheck",
    breaks: "WaitingCardSettles",
    what: "after a restart nobody checks a waiting card again (found in chatCard.ts for a card asked for only in the app)",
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
    name: "second-owner-double-swap",
    breaks: "StaleTapChangesNothing",
    what: "two owners tapping the same card both commit without over == definition fencing",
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
      ? `live v${String(vars["liveVer"])}${vars["paused"] === true ? " paused" : ""}${vars["asleep"] === true ? " asleep" : ""}`
      : Number(vars["archVer"]) > 0
        ? `archived v${String(vars["archVer"])}`
        : "unborn";
  const draft =
    vars["draftBody"] !== "none"
      ? `draft r${String(vars["draftRev"])}(${String(vars["draftBody"])}${Number(vars["draftBack"]) > 0 ? ` back v${String(vars["draftBack"])}` : ""})`
      : "no draft";
  const chk = recOf(vars["chk"]);
  const cardRec = recOf(vars["card"]);
  const card = cardRec["active"] === true ? `card over v${String(cardRec["live"])}` : "no card";
  const rec = `rec=${String(vars["recVal"])}@${String(vars["recRev"])}${vars["gone"] === true ? " removed" : ""}${vars["linkedOk"] === true ? "" : " linkBad"}`;
  return `${up} def=${String(vars["defNum"])} ${live} | ${draft} chk=${String(chk["res"])} ${card} | ${rec}`;
};

export const step = (action: string, _from: Vars, to: Vars) => {
  const chk = recOf(to["chk"]);
  switch (action) {
    case "DraftSave":
      return `Owner drafts ${String(to["draftBody"])} (rev ${String(to["draftRev"])})`;
    case "GoBackDraft":
      return `Owner drafts going back to v${String(to["draftBack"])}`;
    case "DraftDiscard":
      return "Owner discards the draft";
    case "CheckStart":
      return `Background check starts (def ${String(to["defNum"])})`;
    case "CheckFinish":
      return `Check finishes (${String(chk["res"])})`;
    case "AskToPublish":
      return "The publish card is shown, or answers again";
    case "TapCard":
      return `Owner taps publish -> live v${String(to["liveVer"])} (${String(to["draftBody"])})`;
    case "FinishPendingTap":
      return "Pending tap runs store.publish";
    case "TapStaleCard":
      return "Owner taps a stale card from chat";
    case "LooksPublish":
      return `New looks go live at once, or are undone -> live v${String(to["liveVer"])}`;
    case "SecondOwnerPublishOther":
      return `Second owner publishes other Space (def ${String(to["defNum"])})`;
    case "TogglePause":
      return to["paused"] === true ? "Owner pauses Space" : "Owner resumes Space";
    case "Archive":
      return `Owner archives v${String(to["archVer"])}`;
    case "Sleep":
      return "Owner puts the Space away while others still use it";
    case "Wake":
      return "Owner brings the put-away Space back";
    case "BringBackFast":
      return `Owner brings back v${String(to["liveVer"])} directly`;
    case "BringBackAsDraft":
      return "Bring-back falls back to draft (beside/engine changed)";
    case "LinkedRecordChange":
      return `Linked Space record changes (linkedOk=${String(to["linkedOk"])})`;
    case "RemoveRecord":
      return `Someone removes the record (${String(to["recVal"])})`;
    case "PutBack":
      return `Undo puts the record back (${String(to["recVal"])})`;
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
      if (vars["asleep"] === true) return "Put away";
      if (Number(vars["liveVer"]) > 0) return vars["paused"] === true ? "Live (paused)" : "Live";
      if (Number(vars["archVer"]) > 0) return "Archived";
      if (recOf(vars["card"])["active"] === true) return "Publish card shown";
      const chk = recOf(vars["chk"]);
      if (chk["res"] === "passed") return "Check passed";
      if (chk["res"] === "bad") return "Check failed";
      if (listOf(vars["running"]).length > 0) return "Checking";
      return vars["draftBody"] !== "none" ? "Draft saved" : "Not built yet";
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
        case "DraftDiscard":
          return "Discard draft";
        case "TapCard":
          return "Tap publish";
        case "TogglePause":
          return to["paused"] === true ? "Pause" : "Resume";
        case "Archive":
          return "Archive";
        case "Sleep":
          return "Put away";
        case "Wake":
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
