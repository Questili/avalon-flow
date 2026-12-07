import {
  KinActionId,
  KinWidgetId,
  kinApprovalWidgetId,
  type KinPendingActionState,
} from "@t3tools/contracts";
import { at, backlogScene, web } from "./fixtures.ts";

export function approvalScene(
  name: string,
  title: string,
  states: ReadonlyArray<{
    readonly state: KinPendingActionState;
    readonly body: string;
    readonly open?: boolean;
  }>,
  text: string,
  extra: ReadonlyArray<string> = [],
) {
  return backlogScene(name, title, {
    covers: [
      ...web(
        "card",
        ...states.flatMap(({ state, open }) => (open === true ? [] : [`approval.${state}`])),
      ),
      ...extra,
    ],
    messages: states.map(({ body }) => ({ body })),
    cards: states.map(({ state, open }, row) => {
      const actionId = KinActionId.make(`sim-${name}-${row}`);
      return {
        row,
        widget: {
          widgetId: KinWidgetId.make(kinApprovalWidgetId(actionId)),
          type: "approval",
          state: { actionId, state },
          closedAt: open === true ? null : at,
        },
      };
    }),
    settle: { text },
  });
}
