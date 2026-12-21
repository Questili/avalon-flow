import {
  KIN_WORK_ALSO_ON_MAX,
  KinAgentId,
  KinPersonId,
  type KinWorkPrincipal,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { kinWorkPrincipalKey, KIN_WORK_NO_DRAFT } from "./kinWork.ts";
import {
  kinWorkDraftAssigned,
  kinWorkDraftDropHolder,
  kinWorkToggleAssignee,
} from "./kinWorkDraft.ts";

// Invented people and agents only.
const person = (id: string): KinWorkPrincipal => ({
  _tag: "person",
  personId: KinPersonId.make(id),
});
const agent = (id: string): KinWorkPrincipal => ({ _tag: "agent", agentId: KinAgentId.make(id) });
const me = person("invented-ana");
const zoya = person("invented-zoya");
const finance = agent("invented-finance");
const self = kinWorkPrincipalKey(me);
const tap = (who: KinWorkPrincipal) => ({ key: kinWorkPrincipalKey(who), principal: who });

describe("a new task's people", () => {
  it("keeps it with the reader until someone else is picked, and lists the holder first", () => {
    expect(kinWorkDraftAssigned(KIN_WORK_NO_DRAFT, self)).toEqual({
      ownerKey: self,
      alsoOn: [],
      keys: [self],
      full: false,
    });
    const shared = { ...KIN_WORK_NO_DRAFT, owner: zoya, alsoOn: [me, finance] };
    expect(kinWorkDraftAssigned(shared, self).keys).toEqual([
      kinWorkPrincipalKey(zoya),
      self,
      kinWorkPrincipalKey(finance),
    ]);
  });

  it("puts someone on, takes them off, and adds no one past the limit", () => {
    const withZoya = kinWorkToggleAssignee(KIN_WORK_NO_DRAFT, tap(zoya), self);
    expect(withZoya).toMatchObject({ owner: null, alsoOn: [zoya] });
    expect(kinWorkToggleAssignee(withZoya, tap(zoya), self).alsoOn).toEqual([]);
    const full = {
      ...KIN_WORK_NO_DRAFT,
      alsoOn: Array.from({ length: KIN_WORK_ALSO_ON_MAX }, (_, n) => person(`invented-${n}`)),
    };
    expect(kinWorkDraftAssigned(full, self).full).toBe(true);
    expect(kinWorkToggleAssignee(full, tap(finance), self)).toBe(full);
  });

  it("passes it on when the holder is tapped, back to the reader as no owner, never to nobody", () => {
    const shared = { ...KIN_WORK_NO_DRAFT, owner: zoya, alsoOn: [me, finance] };
    expect(kinWorkToggleAssignee(shared, tap(zoya), self)).toMatchObject({
      owner: null,
      alsoOn: [finance],
    });
    const toAgent = { ...KIN_WORK_NO_DRAFT, alsoOn: [finance] };
    expect(kinWorkToggleAssignee(toAgent, tap(me), self)).toMatchObject({
      owner: finance,
      alsoOn: [],
    });
    expect(kinWorkDraftDropHolder(KIN_WORK_NO_DRAFT, self)).toBe(KIN_WORK_NO_DRAFT);
    expect(kinWorkToggleAssignee(KIN_WORK_NO_DRAFT, tap(me), self)).toBe(KIN_WORK_NO_DRAFT);
  });
});
