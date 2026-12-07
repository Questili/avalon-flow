import ts from "typescript-legacy";
import type { CatalogueEntry } from "../types.ts";
import { explainBranch, causes, cashProjectionMethod } from "./causes.ts";
import type { InventoryEntry, LegacyResolution } from "./model.ts";
import { failureCause, shippedWeb, visibility } from "./policy.ts";
import {
  busyFlag,
  enclosingComponent,
  textOf,
  copyFor,
  localTargets,
  predicates,
  prop,
  sourceLocation,
  tag,
  type SourceReader,
} from "./source.ts";
import type { Candidate } from "./web/inventory.ts";

const failures = {
  offline: [
    "failed:no-answer",
    "The read returns no usable answer; show the connection advice and Retry.",
  ],
  busy: [
    "failed:busy",
    "The read returns unavailable or disabled; show the busy message and Retry.",
  ],
  refused: [
    "refused:not-allowed",
    "The read returns not allowed; show the host's refusal without Retry.",
  ],
  "refused-device": ["refused:device", "The read returns a device authorization error; no Retry."],
  gone: [
    "failed:not-found",
    "The read returns not found; show that the item is gone without Retry.",
  ],
  changed: [
    "failed:conflict",
    "The read returns conflict; show that the item changed without Retry.",
  ],
  invalid: [
    "failed:invalid",
    "The read returns an invalid request reason; show the host's message without Retry.",
  ],
} as const;

const phoneFailure: Readonly<Record<string, keyof typeof failures>> = {
  "not-allowed": "refused",
  "device-refused": "refused-device",
  conflict: "changed",
  offline: "offline",
  busy: "busy",
  gone: "gone",
  invalid: "invalid",
};

const labels: Readonly<Record<string, string>> = {
  loading: "Waiting for content",
  empty: "Nothing to show",
  failed: "The action or read failed",
  refused: "Access or action refused",
  offline: "Offline",
  reconnecting: "Reconnecting",
  pending: "Action in progress",
  disabled: "Control disabled",
  older: "Host too old",
  "older-server": "Host too old",
  one: "One item",
  many: "Items shown",
  huge: "Large amount of content",
  streaming: "Live response",
  toast: "Notification",
  ready: "Ready",
  badge: "Status badge",
  banner: "Status banner",
  "first-run": "First run",
};

const human = (text: string) =>
  text
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[-_:]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const title = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

function reviewedLabel(entry: CatalogueEntry) {
  const variant = human(entry.id.split(".").at(-1) ?? "").replace(/ \d+$/, "");
  const kind = entry.state.split(":")[0] ?? "";
  return `${entry.screen}: ${title(variant || labels[kind] || kind)}`;
}

function branchLabel(screen: string, state: string, view: string, copy: string | undefined) {
  const kind = state.split(":")[0] ?? "";
  const visible = human(view.replace(/^Kin/, "").replace(/Popup$/, ""));
  return `${screen}: ${copy ?? (kind === "variant" ? `Shows ${visible}` : (labels[kind] ?? title(human(kind))))}`;
}

function inferKind(origin: string, oldKind: string, view: string, condition: string, path: string) {
  if (origin === "toast") return "toast";
  const pending = /(?:busy|pending|testing|saving|stopping|downloading)/i.test(condition);
  const skeleton = /Skeleton|Spinner|Loader|Loading/.test(view);
  const problem = /(?:Failure|failed|error|problem)/i.test(condition);
  if (/Ghost$/.test(view) && /pending|loading|fetching/i.test(condition)) return "loading";
  if (problem && !/\|\|/.test(condition) && (view === "Alert" || view === "ErrorBanner"))
    return "failed";
  if (origin === "loading" || skeleton) return pending ? "pending" : "loading";
  if (origin === "older")
    return /older|unsupported|lacks|version/i.test(condition) ? "older-server" : "failed";
  if (origin === "alert") return problem && !/\|\|/.test(condition) ? "failed" : "banner";
  if (origin === "notice") return /refused/.test(condition) ? "refused" : "notice";
  if (origin === "empty") return /Unavailable|Error|Failed/.test(path) ? "failed" : "empty";
  if (!["failure-branch", "conditional", "early-return"].includes(origin)) return oldKind;
  if (
    /(?:^|[.])Popup$/.test(view) ||
    (/Popover|Dialog/.test(view) && /pending|open/i.test(condition))
  )
    return "dialog";
  if (/(?:Dialog|Sheet|Menu|Tooltip|Popover|Combobox).*Popup/.test(view)) return "popover";
  if (/=== "?refused|Refused/.test(condition)) return "refused";
  if (/(?:empty|(?:length|rowCount) === 0)/i.test(condition)) return "empty";
  if (/(?:pageStale|offline|reconnecting)/i.test(condition)) return "offline";
  if (/(?:\.status|\.state) (?:===|!==)/.test(condition)) return "status";
  if (/(?:Notice|Alert|Error|Banner|Failed)/.test(view) && problem) return "failed";
  if (/^(?:loading|empty|many|failed|streaming|offline|pending)$/.test(oldKind)) return "variant";
  if (oldKind === "first-run" && /\.isNew\b/.test(condition)) return "editing";
  if (oldKind === "first-run" && /^!/.test(condition)) return "variant";
  return oldKind;
}

const reviewedBranchMethods: Readonly<Record<string, string>> = {
  "apps/web/src/kin/KinDeals.tsx:412": "kin.work.deals",
  "apps/web/src/kin/KinScheduledPage.tsx:352": "kin.scheduled.get",
  "apps/web/src/kin/KinFilesPage.tsx:415": "kin.files.list",
  "apps/web/src/kin/KinMoneyAnswers.tsx:441": cashProjectionMethod,
  "apps/web/src/kin/KinRecommendations.tsx:69": "kin.recommendations.list",
  "apps/web/src/kin/KinDocsList.tsx:257": "kin.search",
  "apps/web/src/kin/KinCountryCard.tsx:97": "kin.work.answerCountryCard",
  "apps/web/src/kin/KinCheckIns.tsx:133": "kin.checkIns.list",
  "apps/web/src/kin/KinChatList.tsx:118": "kin.chats.subscribe",
  "apps/web/src/kin/KinChatList.tsx:132": "kin.chats.subscribe",
  "apps/web/src/kin/KinConnectionPage.tsx:308": "kin.connections.get",
  "apps/web/src/kin/KinConnectionPage.tsx:309": "kin.connections.get",
  "apps/web/src/kin/KinCountryCard.tsx:66": "kin.work.answerCountryCard",
  "apps/web/src/kin/KinCountryCard.tsx:94": "kin.work.answerCountryCard",
  "apps/web/src/kin/KinCountryCard.tsx:102": "kin.work.answerCountryCard",
  "apps/web/src/kin/KinReceipts.tsx:123": "kin.work.receipts",
  "apps/web/src/kin/KinDocsList.tsx:573": "kin.docs.list",
  "apps/web/src/kin/KinDocsList.tsx:598": "kin.docs.list",
  "apps/web/src/kin/KinDocPage.tsx:768": "kin.docs.history",
  "apps/web/src/kin/KinReceipts.tsx:512": "kin.work.makeReceipt",
  "apps/web/src/kin/KinReceipts.tsx:518": "kin.work.makeReceipt",
  "apps/web/src/kin/KinReach.tsx:308": "kin.reach.set",
  "apps/web/src/kin/KinMyMailbox.tsx:67": "kin.connections.mine",
  "apps/web/src/kin/KinDeveloper.tsx:243": "kin.blocks.top",
  "apps/web/src/kin/settings/KinBankSendersSection.tsx:165": "kin.bankSenders.list",
  "apps/mobile/src/features/chats/KinWatchLogScreen.tsx:265": "kin.watches.log",
};

const phoneCorrections: Readonly<
  Record<string, Partial<Pick<CatalogueEntry, "state" | "cause" | "source">>>
> = {
  "phone.host.status.mark-handled": {
    state: "ready",
    cause:
      "The host returns a health row with an unresolved issue that the owner can mark handled.",
  },
  "phone.docs.one": {
    source: "apps/mobile/src/features/chats/KinDocsList.tsx:974",
    cause: "kin.docs.list returns one document in the chosen section.",
  },
  "phone.import.checked": { source: "apps/mobile/src/features/chats/KinImportScreen.tsx:431" },
};

export function normalize(reader: SourceReader, candidates: readonly Candidate[]) {
  const resolver = causes(reader);
  const web = shippedWeb(reader);
  const entries = new Map<string, InventoryEntry>();
  const aliases: Record<string, LegacyResolution> = {};
  const equivalents = new Map<string, string>();
  function exclude(id: string, excluded: string) {
    aliases[id] = { excluded };
  }
  for (const raw of candidates) {
    const { origin, failureVariant, ...base } = raw;
    let entry = { ...base, ...phoneCorrections[base.id] };
    const splitAt = entry.source.lastIndexOf(":");
    const path = entry.source.slice(0, splitAt);
    const lineNo = Number(entry.source.slice(splitAt + 1));
    const source = reader.source(path);
    if (
      source === undefined ||
      !Number.isInteger(lineNo) ||
      lineNo < 1 ||
      lineNo > source.tree.getLineStarts().length
    )
      throw new Error(`Catalogue source does not exist: ${entry.id} → ${entry.source}`);
    const reviewed = origin === "reviewed";
    const phoneVariant =
      /-failed-(not-allowed|device-refused|conflict|offline|busy|gone|invalid)$/.exec(
        entry.id,
      )?.[1];
    const variant =
      failureVariant ?? (phoneVariant === undefined ? undefined : phoneFailure[phoneVariant]);
    const view =
      variant !== undefined
        ? source.findFailure(lineNo)
        : reviewed
          ? source
              .at(lineNo)
              .find((n) => ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n))
          : source.rendered(lineNo, origin);

    if (path.endsWith("/SettingsPanels.tsx") && enclosingComponent(view) === "AboutSettingsPanel")
      entry = { ...entry, screen: "Settings › About", reach: "/settings/about" };

    if (
      entry.id === "phone.settings.appearance-hidden-coding" ||
      entry.id === "web.kin-chat.card.unknown.empty-text" ||
      (/^web\.money-add-bills\./.test(entry.id) && path.endsWith("/KinBills.tsx") && lineNo < 340)
    ) {
      exclude(entry.id, "This route or branch is not available in the shipped Avalon Flow build.");
      continue;
    }
    if (
      entry.id === "phone.push-watch.watching" ||
      /\/(?:kinOverlayParts|SidebarRowLayoutRow|ComposerStashBadge)\.tsx:\d+$/.test(entry.source) ||
      entry.id === "web.one-list.variant-column-id-title" ||
      entry.id === "web.work-shared-parts-notices-load-failed.failed-failure-retry"
    ) {
      exclude(
        entry.id,
        "A shared primitive, styling/detail in the ready layout, or background behavior, not a separate screen state.",
      );
      continue;
    }
    if (origin === "cardinality-clone") {
      exclude(entry.id, "The scanner cloned the empty branch; it does not render this list size.");
      continue;
    }
    if ((!reviewed || variant !== undefined) && view === undefined) {
      exclude(entry.id, "No visible render or verified failure consumer at this branch.");
      continue;
    }
    let state = entry.state;
    let cause = entry.cause;
    let sourceRef = entry.source;
    let dedupe: string | undefined;
    let label = reviewedLabel(entry);
    let methods: readonly string[] = [];
    if (view) {
      const loc = sourceLocation(view);
      const audited =
        reviewedBranchMethods[loc] ??
        reviewedBranchMethods[entry.source] ??
        (path.endsWith("/KinWorkLists.tsx") &&
        origin === "pending" &&
        /^web\.one-list\./.test(entry.id)
          ? "kin.work.updateList"
          : undefined);
      const tested = resolver.methods(localTargets(view));
      const jsx = ts.isJsxOpeningElement(view) || ts.isJsxSelfClosingElement(view);
      const visual = jsx ? tag(view) : "Toast";
      if (
        !reviewed &&
        /^Kin(?:Screen|Settings|Work)?Loading$/.test(visual) &&
        !predicates(view).length
      ) {
        exclude(entry.id, "An unconditional loading primitive without a screen trigger here.");
        continue;
      }
      const copy = jsx ? copyFor(view) : undefined;
      const pending = origin === "pending" && jsx ? busyFlag(view) : undefined;
      const disabled = jsx ? prop(view, "disabled")?.initializer?.getText() : undefined;
      if (!reviewed && origin === "pending" && !(pending || disabled)) {
        exclude(entry.id, "The scanner inferred a pending state without a disabled control.");
        continue;
      }
      methods = audited ? [audited] : tested.length === 1 ? tested : [];
      if (variant !== undefined && jsx) {
        const named = [...entry.cause.matchAll(/\bkin(?:\.[\w]+){2,}\b/g)].map((m) => m[0]);
        if (reviewed && !audited && named.length === 1) methods = named;
        const allowed = failureCause(view, methods.length ? methods : named);
        if (!allowed.has(variant)) {
          exclude(
            entry.id,
            "The call site discards this cause, maps it before rendering, or does not declare it.",
          );
          continue;
        }
        const wording = failures[variant as keyof typeof failures];
        if (wording === undefined) throw new Error(`No failure wording for ${variant}`);
        state = wording[0];
        if (!methods.length && reviewed) methods = [...new Set(named)];
        cause = methods.length
          ? `${methods.join(" / ")} → ${wording[1]}`
          : `${explainBranch(view, "failed", resolver)} ${wording[1]}`;
        label = `${entry.screen}: ${title(variant === "offline" ? "Read didn't answer; Retry" : human(state.split(":")[1] ?? state))}`;
        sourceRef = loc;
      } else if (!reviewed) {
        const stateKind = entry.state.split(":")[0];
        const nearest = predicates(view)[0];
        const predicate = nearest ? textOf(nearest.condition) : "";
        const asserted = nearest ? nearest.positive === !predicate.startsWith("!") : false;
        const kind =
          /failed|error/i.test(predicate) &&
          jsx &&
          ts.isJsxElement(view.parent) &&
          /role="alert"/.test(view.parent.getText())
            ? "failed"
            : inferKind(origin, stateKind ?? "variant", visual, predicate, path);
        // A generic condition around a failure component is not an extra failure of its own.
        if (/^KinLoadFailed/.test(visual)) {
          exclude(
            entry.id,
            "This branch renders a shared failure already catalogued at the cause-consuming call site.",
          );
          continue;
        }
        state =
          jsx &&
          prop(view, "role")?.initializer?.getText() === '"alert"' &&
          /problem|failed|failure|error/i.test(predicate)
            ? "failed"
            : jsx &&
                /Skeleton|Loading|Spinner/.test(visual) &&
                /AsyncResult\.isFailure/.test(predicate) &&
                !asserted
              ? "loading"
              : jsx && /^(?:waiting|loading|isLoading)$/.test(predicate) && asserted
                ? "loading"
                : kind;
        if (entry.id === "web.chat-list-kin-sidebar.loading-2") {
          state = "loading:row-title";
        }
        cause = audited
          ? `${audited} → ${explainBranch(view, kind, { methods: () => [] }, pending?.flag)}`
          : explainBranch(view, kind, resolver, pending?.flag);
        if (entry.id === "web.chat-list-kin-sidebar.loading-2")
          cause =
            "kin.chats.subscribe emits the row without a resolved display title; only its title is a skeleton.";
        if (entry.id === "web.project-page.variant-props-pagestale")
          cause =
            "Prime the kin.work.project result, then interrupt the refresh; retain its cached page while props.pageStale is true.";
        if (entry.id === "web.ask-card-blocks.variant-href-null")
          cause =
            "Open a question card with a reference that the client cannot turn into a link; it renders the label as text.";
        if (/^web\.task-record-sheet\.pending/.test(entry.id) && !audited)
          cause = explainBranch(view, kind, { methods: () => [] }, pending?.flag);
        if (entry.id === "web.settings-environments.loading-pendingwslchange-kind-enable") {
          state = "pending:wsl-change";
          cause =
            "Confirm the WSL backend change and hold the backend update while the confirmation is open.";
        }
        sourceRef = loc;
        label = branchLabel(entry.screen, state, visual, copy);
        dedupe = pending
          ? `${entry.surface}|${entry.screen}|${path}|${pending.group}|${pending.flag}`
          : `${entry.surface}|${entry.screen}|${loc}|${kind}`;
      }
    }
    const access = visibility(entry, view, resolver, reader, web);
    if (access.builds.length === 0 || access.roles.length === 0) {
      exclude(entry.id, "The enclosing build or permission guard prevents this branch.");
      continue;
    }
    const equivalentKey =
      dedupe === undefined ? undefined : `${dedupe}|${access.roles.join()}|${access.builds.join()}`;
    const equivalent = equivalentKey === undefined ? undefined : equivalents.get(equivalentKey);
    if (equivalent !== undefined) {
      aliases[entry.id] = { id: equivalent };
      continue;
    }
    if (equivalentKey !== undefined) equivalents.set(equivalentKey, entry.id);
    if (entries.has(entry.id)) throw new Error(`Duplicate canonical catalogue id ${entry.id}`);
    entries.set(entry.id, {
      ...entry,
      ...access,
      state,
      label,
      source: sourceRef,
      cause,
      ...(/\.ios\.tsx?:/.test(sourceRef)
        ? { platform: "ios" as const }
        : /\.android\.tsx?:/.test(sourceRef)
          ? { platform: "android" as const }
          : {}),
    });
  }
  return { entries: [...entries.values()], aliases };
}
