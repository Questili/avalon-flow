import { useAtomValue } from "@effect/atom-react";
import {
  avalonEngineHitMeta,
  avalonEnginePageContext,
  avalonEngineQuickAddDescription,
} from "@t3tools/client-runtime/avalon/engine/search";
import {
  avalonSearchStands,
  avalonSearchWords,
} from "@t3tools/client-runtime/avalon/avalonSearchStands";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import * as Atom from "effect/reactivity/Atom";
import { PlusIcon } from "lucide-react";

import {
  type CommandPaletteActionItem,
  type CommandPaletteGroup,
  ITEM_ICON_CLASS,
} from "../../components/CommandPalette.logic";
import type { AvalonWorkTarget } from "../useAvalonWork";
import { engineIcon } from "./engineIcon";
import { avalonEngineShownAtom } from "./avalonEngineHooks";
import {
  openAvalonEngineQuickAdd,
  useAvalonEngineQuickAddOptions,
  useAvalonEngineSearch,
} from "./engineSearchHooks";

const noEngineAtom: ReturnType<typeof avalonEngineShownAtom> = Atom.make({
  spaces: [],
  drafts: [],
});

/**
 * Dynamic Space entries for the command palette: "Add <one>" for every kind this viewer may add
 * (pre-filled from the page they are on) and ranked "Open" record hits across every Space.
 */
export function useAvalonEnginePalette(input: {
  readonly target: AvalonWorkTarget | null;
  readonly pathname: string;
  readonly query: string;
  readonly enabled: boolean;
}) {
  const navigate = useNavigate();
  const gt = useGT();
  const searchStr = typeof window === "undefined" ? "" : window.location.search;
  const { spaces } = useAtomValue(
    input.target === null ? noEngineAtom : avalonEngineShownAtom(input.target),
  );
  const pageContext = avalonEnginePageContext(input.pathname, searchStr);
  const { options, about } = useAvalonEngineQuickAddOptions(
    input.target,
    pageContext,
    input.enabled && input.target !== null,
  );
  const searched = input.enabled ? input.target : null;
  const { state, retry } = useAvalonEngineSearch(searched, input.query);

  const addItems: ReadonlyArray<CommandPaletteActionItem> =
    input.target === null
      ? []
      : options.map((option) => ({
          kind: "action",
          value: `action:avalon-engine-add:${option.space}:${option.kind}`,
          searchTerms: [
            "avalon",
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
          description: avalonEngineQuickAddDescription(option),
          icon: <PlusIcon className={ITEM_ICON_CLASS} />,
          run: async () => {
            openAvalonEngineQuickAdd({ target: input.target!, option, about });
          },
        }));

  const hits =
    input.target === null || state.answered !== avalonSearchWords(input.query)
      ? []
      : (state.hits ?? []);
  const searchGroup: CommandPaletteGroup | null =
    input.target === null || hits.length === 0
      ? null
      : {
          value: "avalon-engine-search",
          label: state.more ? gt`Spaces · add a word to narrow` : gt`Spaces`,
          items: hits.map((hit) => {
            const Icon = engineIcon(spaces.find((one) => one.space === hit.space)?.icon);
            return {
              kind: "action",
              value: `avalon-engine-hit:${hit.id}`,
              searchTerms: [hit.title, hit.key, hit.spaceName, hit.kindLabel, "open"],
              title: hit.title,
              description: [hit.spaceName, avalonEngineHitMeta(hit), hit.snippet]
                .filter((part): part is string => part !== undefined && part !== "")
                .join(" · "),
              icon: <Icon className={ITEM_ICON_CLASS} />,
              run: async () => {
                await navigate({
                  to: "/avalon/$environmentId/$orgId/engine/$space",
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

  return {
    addItems,
    searchGroup,
    stands: avalonSearchStands(state, searched === null ? "" : input.query),
    retry,
  };
}
