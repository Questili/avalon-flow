import { useAtomValue } from "@effect/atom-react";
import {
  kinEngineHitMeta,
  kinEnginePageContext,
  kinEngineQuickAddDescription,
} from "@t3tools/client-runtime/kin/engine/search";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { Atom } from "effect/reactivity";
import { PlusIcon } from "lucide-react";

import {
  type CommandPaletteActionItem,
  type CommandPaletteGroup,
  ITEM_ICON_CLASS,
} from "../../components/CommandPalette.logic";
import type { KinWorkTarget } from "../useKinWork";
import { engineIcon } from "./engineIcon";
import { kinEngineShownAtom } from "./kinEngineHooks";
import {
  openKinEngineQuickAdd,
  useKinEngineQuickAddOptions,
  useKinEngineSearch,
} from "./engineSearchHooks";

const noEngineAtom: ReturnType<typeof kinEngineShownAtom> = Atom.make({ spaces: [], drafts: [] });

/**
 * Dynamic Space entries for the command palette: "Add <one>" for every kind this viewer may add
 * (pre-filled from the page they are on) and ranked "Open" record hits across every Space.
 */
export function useKinEnginePalette(input: {
  readonly target: KinWorkTarget | null;
  readonly pathname: string;
  readonly query: string;
  readonly enabled: boolean;
}) {
  const navigate = useNavigate();
  const gt = useGT();
  const searchStr = typeof window === "undefined" ? "" : window.location.search;
  const { spaces } = useAtomValue(
    input.target === null ? noEngineAtom : kinEngineShownAtom(input.target),
  );
  const pageContext = kinEnginePageContext(input.pathname, searchStr);
  const { options, about } = useKinEngineQuickAddOptions(
    input.target,
    pageContext,
    input.enabled && input.target !== null,
  );
  const { state } = useKinEngineSearch(input.enabled ? input.target : null, input.query, true);

  const addItems: ReadonlyArray<CommandPaletteActionItem> =
    input.target === null
      ? []
      : options.map((option) => ({
          kind: "action",
          value: `action:kin-engine-add:${option.space}:${option.kind}`,
          searchTerms: [
            "kin",
            "add",
            "new",
            "create",
            option.one,
            option.many,
            option.spaceName,
            option.doable.label,
            ...option.prefilled,
          ],
          title: option.doable.label,
          description: kinEngineQuickAddDescription(option),
          icon: <PlusIcon className={ITEM_ICON_CLASS} />,
          run: async () => {
            openKinEngineQuickAdd({ target: input.target!, option, about });
          },
        }));

  const hits =
    input.target === null || state.answered !== input.query.trim() ? [] : (state.hits ?? []);
  const searchGroup: CommandPaletteGroup | null =
    input.target === null || hits.length === 0
      ? null
      : {
          value: "kin-engine-search",
          label: state.more ? gt`Spaces · add a word to narrow` : gt`Spaces`,
          items: hits.map((hit) => {
            const Icon = engineIcon(spaces.find((one) => one.space === hit.space)?.icon);
            return {
              kind: "action",
              value: `kin-engine-hit:${hit.id}`,
              searchTerms: [hit.title, hit.key, hit.spaceName, hit.kindLabel, "open"],
              title: hit.title,
              description: [hit.spaceName, kinEngineHitMeta(hit), hit.snippet]
                .filter((part): part is string => part !== undefined && part !== "")
                .join(" · "),
              icon: <Icon className={ITEM_ICON_CLASS} />,
              run: async () => {
                await navigate({
                  to: "/kin/$environmentId/$orgId/engine/$space",
                  params: {
                    environmentId: input.target!.environmentId,
                    orgId: input.target!.orgId,
                    space: hit.space,
                  },
                  search: { record: hit.id },
                });
              },
            };
          }),
        };

  return { addItems, searchGroup };
}
