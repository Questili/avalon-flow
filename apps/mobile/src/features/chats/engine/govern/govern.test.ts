import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import type {
  AvalonEngineArchived,
  AvalonEngineCard,
  AvalonEngineDraftView,
  AvalonEnginePeople,
  AvalonEngineVersion,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  governArchivedLines,
  governBlocked,
  governBringBackOutcome,
  governBulletLines,
  governGapKind,
  governGoBackOutcome,
  governGoneArchiveState,
  governIsDraftClash,
  governManageSurface,
  governMenuEntries,
  governQuietNotice,
  governHeld,
  governNames,
  governVersionRowState,
  parseGovernPart,
} from "./governState";

const root = NodeURL.fileURLToPath(new URL(".", import.meta.url));
const governFiles = NodeFS.readdirSync(root)
  .filter((name) => /\.tsx?$/.test(name) && !name.includes(".test."))
  .map((name) => ({ name, text: NodeFS.readFileSync(NodePath.join(root, name), "utf8") }));

describe("phone govern design system and platform icons", () => {
  it("draws every govern screen from the app's own parts and uses icons mapped on Android", () => {
    const NATIVE = new Set([
      "View",
      "Keyboard",
      "Platform",
      "useWindowDimensions",
      "TextInputInstance",
      "ScrollViewInstance",
    ]);
    const FROM =
      /^(\.\/|\.\.\/(useAvalonEngine|useEngineBuild|enginePage|EngineNeedRow|EngineRulesByChat|EngineWaiting|AvalonEngineImportScreen|engineImportFile|engineIcon)$|\.\.\/\.\.\/(components|state)\/|\.\.\/\.\.\/avalonHaptics$|\.\.\/\.\.\/\.\.\/\.\.\/(components\/ui|lib|native|state)\/|@t3tools\/(client-runtime|contracts)|react$|react-native$|gt-react-native$|effect\/|@effect\/atom-react$|@react-navigation\/native$)/;
    const LOOKS = [
      /\b(rounded|shadow|font-(sans|mono|\[)|text-(xs|sm|base|lg|xl|\[))/,
      /\bbg-(?!screen\b)/,
      /#[0-9a-f]{3,8}["'\s;]|\b(rgba?|hsla?|oklch)\(/i,
      /\b(StyleSheet|fontSize|fontFamily|fontWeight|borderRadius|boxShadow|elevation|backgroundColor)\b/,
      // Hermes has none of these, so a screen that calls one crashes on a phone only.
      /\bIntl\.(ListFormat|RelativeTimeFormat|Segmenter)\b/,
    ];
    const androidSymbols = NodeFS.readFileSync(
      NodePath.resolve(root, "../../../../components/ui/AppSymbol.android.tsx"),
      "utf8",
    );

    expect(governFiles.length).toBeGreaterThan(4);
    const problems = governFiles.flatMap(({ name, text }) => {
      const imports = [...text.matchAll(/import\s+(?:type\s+)?([\s\S]*?)\s+from\s+"([^"]+)"/g)];
      const icons = [...text.matchAll(/\bicon\s*=\s*"([^"]+)"|\bicon:\s*"([^"]+)"/g)]
        .map((match) => match[1] ?? match[2] ?? "")
        .filter((icon) => icon !== "");
      return [
        ...imports
          .filter(([, , from = ""]) => !FROM.test(from))
          .map(([, , from]) => `${name} imports ${from}`),
        ...imports
          .filter(([, , from]) => from === "react-native")
          .flatMap(([, names = ""]) => names.replace(/[{}]|\btype\b/g, "").split(","))
          .map((one) => one.trim())
          .filter((one) => one !== "" && !NATIVE.has(one))
          .map((one) => `${name} draws with react-native's ${one}`),
        ...LOOKS.flatMap((look) => look.exec(text)?.[0] ?? []).map(
          (look) => `${name} styles with ${look}`,
        ),
        ...icons
          .filter(
            (icon) =>
              !androidSymbols.includes(`"${icon}":`) && !androidSymbols.includes(` ${icon}:`),
          )
          .map((icon) => `${name} uses unmapped Android icon ${icon}`),
      ];
    });
    expect(problems).toEqual([]);
  });
});

describe("phone govern state, permissions, offline and clash handling", () => {
  const samplePeople: AvalonEnginePeople = {
    space: "tasks",
    name: "Tasks",
    version: 3,
    owners: [{ id: "p-owner", name: "Maya" }],
    roles: [
      {
        role: "member",
        name: "Member",
        in: [{ space: "tasks", name: "Tasks", version: 3, says: [] }],
        people: [
          {
            id: "p-dev",
            name: "Dev",
            by: { id: "p-owner", name: "Maya" },
            at: Date.parse("2026-12-20T10:00:00Z"),
          },
        ],
      },
      {
        role: "lead",
        name: "Lead",
        in: [{ space: "tasks", name: "Tasks", version: 3, says: [] }],
        people: [
          {
            id: "p-dev",
            name: "Dev",
            by: { id: "p-owner", name: "Maya" },
            at: Date.parse("2026-12-20T10:00:00Z"),
          },
          {
            id: "p-zoya",
            name: "Zoya",
            by: { id: "p-owner", name: "Maya" },
            at: Date.parse("2026-12-20T11:00:00Z"),
          },
        ],
      },
    ],
    team: [
      { id: "p-dev", name: "Dev" },
      { id: "p-zoya", name: "Zoya" },
    ],
  };

  const liveCard: AvalonEngineCard = {
    space: "tasks",
    name: "Tasks",
    version: 3,
    paused: false,
    screens: [],
    kinds: [],
  };

  const archivedCard: AvalonEngineArchived = {
    space: "tasks",
    name: "Tasks",
    version: 3,
    at: Date.parse("2026-12-22T09:00:00Z"),
    by: { id: "p-owner", name: "Maya" },
    everyone: ["Viewer"],
    people: [{ id: "p-dev", name: "Dev", role: "Member" }],
  };

  const draftClean: AvalonEngineDraftView = {
    draftId: "tasks",
    space: "tasks",
    body: "",
    rev: 2,
    over: 3,
    backTo: 2,
    problems: [],
    card: null,
  };

  const draftWithMisfits: AvalonEngineDraftView = {
    ...draftClean,
    problems: [{ place: "tasks", say: "Task #12 has a priority that version 2 lacks.", fits: [] }],
  };

  it("enforces owner-only gating, paused Space menus, and live-archived clashes", () => {
    expect(governMenuEntries(false, liveCard)).toEqual([]);
    expect(governMenuEntries(true, null)).toEqual([]);
    expect(governMenuEntries(true, liveCard).map((e) => e.kind)).toEqual([
      "people",
      "icon",
      "manage",
    ]);

    expect(
      governManageSurface({ owner: false, spacesReady: true, liveCard, archivedCard: undefined }),
    ).toEqual({
      _tag: "no_access",
    });
    expect(
      governManageSurface({ owner: true, spacesReady: false, liveCard: undefined, archivedCard }),
    ).toEqual({
      _tag: "manage",
    });
    expect(
      governManageSurface({ owner: true, spacesReady: true, liveCard: undefined, archivedCard }),
    ).toEqual({
      _tag: "archived",
      away: archivedCard,
    });
    expect(
      governManageSurface({ owner: true, spacesReady: true, liveCard, archivedCard: undefined }),
    ).toEqual({
      _tag: "manage",
    });

    expect(
      governGoneArchiveState({ archived: { _tag: "loading" }, space: "tasks", online: false }),
    ).toEqual({ _tag: "offline" });
    expect(
      governGoneArchiveState({
        archived: { _tag: "failed", cause: "net" },
        space: "tasks",
        online: false,
      }),
    ).toEqual({ _tag: "offline" });
    expect(
      governGoneArchiveState({ archived: { _tag: "loading" }, space: "tasks", online: true }),
    ).toEqual({ _tag: "loading" });
    expect(
      governGoneArchiveState({
        archived: { _tag: "failed", cause: "boom" },
        space: "tasks",
        online: true,
      }),
    ).toEqual({ _tag: "failed", cause: "boom" });
    expect(
      governGoneArchiveState({
        archived: { _tag: "ready", value: { spaces: [archivedCard] }, stale: false },
        space: "tasks",
        online: true,
      }),
    ).toEqual({ _tag: "archived", away: archivedCard });
    expect(
      governGoneArchiveState({
        archived: { _tag: "ready", value: { spaces: [archivedCard] }, stale: false },
        space: "other",
        online: true,
      }),
    ).toEqual({ _tag: "plain" });
  });

  it("classifies offline, read-only, device refusal, roles, versions, and draft clashes", () => {
    expect(parseGovernPart("versions")).toBe("versions");
    expect(parseGovernPart("bad")).toBeNull();
    expect(parseGovernPart(undefined)).toBeNull();

    expect(governGapKind({ _tag: "loading" }, false)).toBe("offline");
    expect(governGapKind({ _tag: "failed", cause: "net" }, false)).toBe("offline");
    expect(governGapKind({ _tag: "loading" }, true)).toBe("loading");
    expect(governGapKind({ _tag: "failed", cause: "net" }, true)).toBe("failed");
    expect(governGapKind({ _tag: "refused", device: true }, true)).toBe("device_refused");
    expect(governGapKind({ _tag: "refused" }, true)).toBe("refused");

    expect(governQuietNotice(false, true)).toBe("offline");
    expect(governQuietNotice(true, false)).toBe("read_only");
    expect(governQuietNotice(true, true)).toBeNull();
    expect(governBlocked({ online: false, may: true, busy: false })).toBe(true);
    expect(governBlocked({ online: true, may: false, busy: false })).toBe(true);
    expect(governBlocked({ online: true, may: true, busy: true })).toBe(true);
    expect(governBlocked({ online: true, may: true, busy: false })).toBe(false);

    expect(governHeld(samplePeople)).toBe(true);
    expect(governHeld({ ...samplePeople, roles: [] })).toBe(false);
    expect(governNames(samplePeople)).toEqual(["Tasks"]);

    const v3: AvalonEngineVersion = {
      version: 3,
      at: 300,
      by: { id: "p-owner", name: "Maya" },
      says: [],
      live: true,
      backTo: 1,
    };
    const v2: AvalonEngineVersion = { ...v3, version: 2, live: false, backTo: undefined };
    const v1: AvalonEngineVersion = { ...v3, version: 1, live: false, backTo: undefined };
    expect(governVersionRowState(v3, v3)).toBe("live");
    expect(governVersionRowState(v1, v3)).toBe("same_as_live");
    expect(governVersionRowState(v2, v3)).toBe("can_go_back");

    expect(governGoBackOutcome(null)).toEqual({ _tag: "failed" });
    expect(governGoBackOutcome(draftWithMisfits)).toEqual({
      _tag: "misfits",
      draft: draftWithMisfits,
    });
    expect(governGoBackOutcome(draftClean)).toEqual({ _tag: "open_draft", draftId: "tasks" });

    expect(governBringBackOutcome(null)).toEqual({ _tag: "failed" });
    expect(governBringBackOutcome({ _tag: "live", space: liveCard })).toEqual({ _tag: "restored" });
    expect(governBringBackOutcome({ _tag: "draft", draft: draftClean })).toEqual({
      _tag: "open_draft",
      draftId: "tasks",
    });

    expect(
      governIsDraftClash(
        "There is a draft of this Space that isn't live yet. Going back replaces it.",
      ),
    ).toBe(true);
    expect(governIsDraftClash("Tasks changed since you read what this role may do.")).toBe(false);

    expect(governBulletLines("In Tasks, this role:", ["Sees tasks."])).toBe(
      "In Tasks, this role:\n\n• Sees tasks.",
    );
    expect(
      governArchivedLines("Its records come back.", archivedCard, {
        allGetBack: (role) => `Everyone gets ${role} back.`,
        getsBack: (person, role) => `${person} gets ${role} back.`,
        replacesDraft: "Waiting draft replaced.",
      }),
    ).toBe(
      "Its records come back.\n\n• Everyone gets Viewer back.\n\n• Dev gets Member back.\n\n• Waiting draft replaced.",
    );
  });
});
