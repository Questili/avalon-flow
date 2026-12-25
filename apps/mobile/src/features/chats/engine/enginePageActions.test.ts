import { AVALON_ENGINE_SAMPLES } from "@t3tools/client-runtime/avalon/engine/samples.testkit";
import { AvalonOrgId, EnvironmentId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import { enginePageActions } from "./enginePageActions";

const target = { environmentId: EnvironmentId.make("phone"), orgId: AvalonOrgId.make("team") };
const sample = AVALON_ENGINE_SAMPLES.invoiceList;
const list = sample.blocks.find((block) => block._tag === "list")!;
const row = list.rows[0]!;
const added = { id: row.id, kind: row.kind, seq: sample.seq };
const step = { id: "generate", kind: row.kind, label: "Receipt", asks: [], confirm: false };

it.each([true, false])(
  "keeps Space actions, column scope and new rows across dock and stack (import: %s)",
  async (mayImport) => {
    for (const onBack of [undefined, () => {}]) {
      const opened: unknown[] = [];
      const input = {
        target,
        onBack,
        page: {
          ...sample,
          blocks: [
            {
              ...list,
              can: [
                { ...step, makes: "receipts" },
                { ...step, id: "many", adds: { what: "lines" } },
              ],
            },
          ],
        },
        done: { ...target, added, at: 23 },
        mayImport,
        mayExport: !mayImport,
        onImport: () => opened.push("import"),
        onExport: () => opened.push("export"),
        onColumn: (column) => opened.push(column),
        open: (record) => opened.push(record.id),
        send: async () => ({
          _tag: "done",
          seq: 1,
          wrote: [{ kind: "receipts", id: "receipt:1", rev: 1 }],
        }),
        sendStep: async () => ({ _tag: "done", seq: 2, wrote: [] }),
      } satisfies Parameters<typeof enginePageActions>[0];
      const actions = enginePageActions(input);
      actions.onImport?.(row.kind);
      actions.onExport?.(null);
      const column = { block: list.id, query: { search: "Nila" } };
      actions.onFill(column, "total");
      expect(opened).toEqual([
        mayImport ? "import" : "export",
        {
          ...target,
          ...column,
          field: "total",
          space: sample.space.space,
          screen: sample.screen.id,
        },
      ]);
      expect(actions.landed).toEqual({ ...added, at: 23 });
      expect(
        enginePageActions({ ...input, target: { ...target, orgId: AvalonOrgId.make("other") } })
          .landed,
      ).toBeNull();
      const move = (by: string) =>
        actions.send([{ do: "move", by, id: row.id, rev: row.rev }], {
          row,
          title: row.title,
          label: by,
          stage: undefined,
          can: [],
          typeOf: () => undefined,
        });
      expect(await move("many")).toMatchObject({ seq: 2 });
      await move("generate");
      expect(opened.slice(2)).toEqual(["receipt:1"]);
    }
  },
);
