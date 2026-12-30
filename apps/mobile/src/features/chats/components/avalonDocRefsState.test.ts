import type { AvalonMessageRef } from "@t3tools/contracts/avalonChat";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import { avalonDocRefDestination, resolveAvalonDocRefChip } from "./avalonDocRefsState";

const WHERE = { environmentId: EnvironmentId.make("env-1"), orgId: "org-1" };

describe("avalonDocRefsState", () => {
  it("resolves all private ref variants and unavailable records as non-interactive lock chips", () => {
    const privateRecord: AvalonMessageRef = {
      _tag: "record",
      key: "R-7",
      kind: "record",
      title: "a private document",
    };
    const privateDocRecord: AvalonMessageRef = {
      _tag: "record",
      key: "D-9",
      kind: "doc",
      title: "a private document",
    };
    const privateDoc: AvalonMessageRef = {
      _tag: "doc",
      key: "D-10",
      version: 1,
      section: null,
      title: "a private document",
      sectionTitle: null,
    };
    const privateSpace: AvalonMessageRef = {
      _tag: "space",
      space: "finance",
      title: "a private document",
    };
    const unavailableRecord: AvalonMessageRef = {
      _tag: "record",
      key: "R-8",
      kind: "record",
      title: "Q3 Budget",
    };

    expect(avalonDocRefDestination(privateRecord, WHERE)).toBeNull();
    expect(resolveAvalonDocRefChip(privateRecord, WHERE)).toEqual({
      key: "record:R-7",
      interactive: false,
      icon: "lock",
      reason: "privateRecord",
      label: "a private record",
    });

    expect(avalonDocRefDestination(privateDocRecord, WHERE)).toBeNull();
    expect(resolveAvalonDocRefChip(privateDocRecord, WHERE)).toEqual({
      key: "record:D-9",
      interactive: false,
      icon: "lock",
      reason: "privateDoc",
      label: "a private record",
    });

    expect(avalonDocRefDestination(privateDoc, WHERE)).toBeNull();
    expect(resolveAvalonDocRefChip(privateDoc, WHERE)).toEqual({
      key: "D-10:",
      interactive: false,
      icon: "lock",
      reason: "privateDoc",
      label: "a private document",
    });

    expect(avalonDocRefDestination(privateSpace, WHERE)).toBeNull();
    expect(resolveAvalonDocRefChip(privateSpace, WHERE)).toEqual({
      key: "space:finance:",
      interactive: false,
      icon: "lock",
      reason: "privateSpace",
      label: "a private Space",
    });

    expect(avalonDocRefDestination(unavailableRecord, WHERE)).toBeNull();
    expect(resolveAvalonDocRefChip(unavailableRecord, WHERE)).toEqual({
      key: "record:R-8",
      interactive: false,
      icon: "lock",
      reason: "unavailable",
      label: "Q3 Budget",
    });
  });

  it("keeps navigable doc, space, engine record, and record landing refs interactive", () => {
    const docRef: AvalonMessageRef = {
      _tag: "doc",
      key: "D-3",
      version: 2,
      section: "pricing",
      title: "Launch plan",
      sectionTitle: "Pricing",
    };
    expect(resolveAvalonDocRefChip(docRef, WHERE)).toEqual({
      key: "D-3:pricing",
      interactive: true,
      icon: "doc.text",
      label: "Launch plan › Pricing",
      destination: {
        screen: "AvalonDoc",
        params: { ...WHERE, doc: "D-3", section: "pricing" },
      },
    });

    const filesRef: AvalonMessageRef = { _tag: "space", space: "files", title: "Files" };
    expect(resolveAvalonDocRefChip(filesRef, WHERE)).toEqual({
      key: "space:files:",
      interactive: true,
      icon: "square.grid.2x2",
      label: "Files",
      destination: { screen: "AvalonFiles", params: WHERE },
    });

    const engineRecord: AvalonMessageRef = {
      _tag: "record",
      key: "R-1",
      kind: "record",
      space: "sales",
      title: "Acme Deal",
    };
    expect(resolveAvalonDocRefChip(engineRecord, WHERE)).toEqual({
      key: "record:R-1",
      interactive: true,
      icon: "doc.text",
      label: "Acme Deal",
      destination: {
        screen: "AvalonEngineRecord",
        params: { ...WHERE, space: "sales", record: "R-1" },
      },
    });

    const taskRef: AvalonMessageRef = {
      _tag: "record",
      key: "W-9",
      kind: "task",
      title: "Ship fix",
    };
    expect(resolveAvalonDocRefChip(taskRef, WHERE)).toEqual({
      key: "record:W-9",
      interactive: true,
      icon: "doc.text",
      label: "Ship fix",
      destination: {
        screen: "AvalonRecordLanding",
        params: { ...WHERE, key: "W-9" },
      },
    });
  });
});
