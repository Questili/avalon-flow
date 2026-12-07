import type { KinFirstRpc } from "./kinFirstRpc";

export interface KinFirstTasksData {
  readonly environmentId: string;
  readonly orgId: string;
  readonly rpc: KinFirstRpc;
}

export function renderKinFirstTasks(
  _data: KinFirstTasksData,
  _head: HTMLElement,
  _body: HTMLElement,
  fail: () => void,
) {
  fail();
}
