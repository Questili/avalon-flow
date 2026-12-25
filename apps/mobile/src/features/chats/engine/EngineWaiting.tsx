import { AVALON_ENGINE_PAGE_COPY } from "@t3tools/client-runtime/avalon/engine/pageCopy";
import { useNavigation } from "@react-navigation/native";
import { AVALON_SPACE_COPY } from "@t3tools/client-runtime/avalon/avalonSpace";
import type { AvalonWorkReadState } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import { useGT, useMessages } from "gt-react-native";
import type { ReactNode } from "react";

import { EmptyState } from "../../../components/ui/EmptyState";
import { AvalonLoadFailed } from "../components/AvalonLoadFailed";
import { AvalonSkeletonStatus, AvalonWorkRowSkeletons } from "../components/AvalonSkeletons";
import { AvalonWorkFrame } from "../components/AvalonWorkPieces";
import { useEngineSearch, type EngineSearchWords } from "./useEngineSearch";

/** The page's own bar over whatever stands in for a page that isn't here. */
export function EngineWaiting(props: {
  readonly state: Exclude<AvalonWorkReadState<unknown>, { readonly _tag: "ready" }>;
  readonly title: string;
  readonly onRetry: () => void;
  readonly tabs?: ReactNode;
  /** It stands in for one record's page, not a Space's. */
  readonly record?: boolean;
  /** The page it stands in for can be searched: what is typed meanwhile is kept for it here. */
  readonly words?: EngineSearchWords | undefined;
}) {
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const { state, words } = props;
  const search = useEngineSearch(props.title, words?.value ?? "", (text) => words?.onChange(text));
  return (
    <AvalonWorkFrame
      title={props.title}
      onBack={() => navigation.goBack()}
      {...(words !== undefined && state._tag === "loading" ? { search } : {})}
    >
      {props.tabs}
      {state._tag === "loading" ? (
        <AvalonSkeletonStatus label={gt`Loading`}>
          <AvalonWorkRowSkeletons />
        </AvalonSkeletonStatus>
      ) : state._tag === "failed" ? (
        <AvalonLoadFailed
          title={m(AVALON_SPACE_COPY.loadFailed)}
          cause={state.cause}
          onRetry={props.onRetry}
        />
      ) : (
        <EmptyState
          variant="plain"
          title={
            props.record
              ? m(AVALON_ENGINE_PAGE_COPY.gone)
              : m(state._tag === "gone" ? AVALON_SPACE_COPY.gone : AVALON_SPACE_COPY.noAccessTitle)
          }
          detail={
            props.record
              ? m(AVALON_ENGINE_PAGE_COPY.goneDetail)
              : state._tag === "gone"
                ? m(AVALON_SPACE_COPY.goneDetail)
                : gt`An owner can open it to you.`
          }
        />
      )}
    </AvalonWorkFrame>
  );
}
