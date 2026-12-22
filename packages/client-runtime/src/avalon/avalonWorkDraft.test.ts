import {
  AVALON_WORK_ALSO_ON_MAX,
  AvalonAgentId,
  AvalonPersonId,
  type AvalonWorkPrincipal,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { avalonWorkPrincipalKey, AVALON_WORK_NO_DRAFT } from "./avalonWork.ts";
import {
  avalonWorkDraftAssigned,
  avalonWorkDraftDropHolder,
  avalonWorkToggleAssignee,
} from "./avalonWorkDraft.ts";

// Invented people and agents only.
const person = (id: string): AvalonWorkPrincipal => ({
  _tag: "person",
  personId: AvalonPersonId.make(id),
});
const agent = (id: string): AvalonWorkPrincipal => ({
  _tag: "agent",
  agentId: AvalonAgentId.make(id),
});
const me = person("invented-ana");
const zoya = person("invented-zoya");
const finance = agent("invented-finance");
const self = avalonWorkPrincipalKey(me);
const tap = (who: AvalonWorkPrincipal) => ({ key: avalonWorkPrincipalKey(who), principal: who });

describe("a new task's people", () => {
  it("keeps it with the reader until someone else is picked, and lists the holder first", () => {
    expect(avalonWorkDraftAssigned(AVALON_WORK_NO_DRAFT, self)).toEqual({
      ownerKey: self,
      alsoOn: [],
      keys: [self],
      full: false,
    });
    const shared = { ...AVALON_WORK_NO_DRAFT, owner: zoya, alsoOn: [me, finance] };
    expect(avalonWorkDraftAssigned(shared, self).keys).toEqual([
      avalonWorkPrincipalKey(zoya),
      self,
      avalonWorkPrincipalKey(finance),
    ]);
  });

  it("puts someone on, takes them off, and adds no one past the limit", () => {
    const withZoya = avalonWorkToggleAssignee(AVALON_WORK_NO_DRAFT, tap(zoya), self);
    expect(withZoya).toMatchObject({ owner: null, alsoOn: [zoya] });
    expect(avalonWorkToggleAssignee(withZoya, tap(zoya), self).alsoOn).toEqual([]);
    const full = {
      ...AVALON_WORK_NO_DRAFT,
      alsoOn: Array.from({ length: AVALON_WORK_ALSO_ON_MAX }, (_, n) => person(`invented-${n}`)),
    };
    expect(avalonWorkDraftAssigned(full, self).full).toBe(true);
    expect(avalonWorkToggleAssignee(full, tap(finance), self)).toBe(full);
  });

  it("passes it on when the holder is tapped, back to the reader as no owner, never to nobody", () => {
    const shared = { ...AVALON_WORK_NO_DRAFT, owner: zoya, alsoOn: [me, finance] };
    expect(avalonWorkToggleAssignee(shared, tap(zoya), self)).toMatchObject({
      owner: null,
      alsoOn: [finance],
    });
    const toAgent = { ...AVALON_WORK_NO_DRAFT, alsoOn: [finance] };
    expect(avalonWorkToggleAssignee(toAgent, tap(me), self)).toMatchObject({
      owner: finance,
      alsoOn: [],
    });
    expect(avalonWorkDraftDropHolder(AVALON_WORK_NO_DRAFT, self)).toBe(AVALON_WORK_NO_DRAFT);
    expect(avalonWorkToggleAssignee(AVALON_WORK_NO_DRAFT, tap(me), self)).toBe(
      AVALON_WORK_NO_DRAFT,
    );
  });
});
