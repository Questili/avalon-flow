import { KIN_ENGINE_PAGE_COPY } from "@t3tools/client-runtime/kin/engine/pageCopy";
import { useNavigation } from "@react-navigation/native";
import { KIN_SPACE_COPY } from "@t3tools/client-runtime/kin/kinSpace";
import type { KinWorkReadState } from "@t3tools/client-runtime/kin/kinWorkForms";
import { useGT, useMessages } from "gt-react-native";
import type { ReactNode } from "react";

import { EmptyState } from "../../../components/ui/EmptyState";
import { KinLoadFailed } from "../components/KinLoadFailed";
import { KinSkeletonStatus, KinWorkRowSkeletons } from "../components/KinSkeletons";
import { KinWorkFrame } from "../components/KinWorkPieces";
import { useEngineSearch } from "./useEngineSearch";

/** The page's own bar over whatever stands in for a page that isn't here. */
export function EngineWaiting(props: {
  readonly state: Exclude<KinWorkReadState<unknown>, { readonly _tag: "ready" }>;
  readonly title: string;
  readonly onRetry: () => void;
  readonly tabs?: ReactNode;
  /** It stands in for one record's page, not a Space's. */
  readonly record?: boolean;
  /** The page it stands in for can be searched. */
  readonly searches?: boolean;
}) {
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const { state } = props;
  const search = useEngineSearch(props.title);
  return (
    <KinWorkFrame
      title={props.title}
      onBack={() => navigation.goBack()}
      {...(props.searches && state._tag === "loading" ? { search } : {})}
    >
      {props.tabs}
      {state._tag === "loading" ? (
        <KinSkeletonStatus label={gt`Loading`}>
          <KinWorkRowSkeletons />
        </KinSkeletonStatus>
      ) : state._tag === "failed" ? (
        <KinLoadFailed
          title={m(KIN_SPACE_COPY.loadFailed)}
          cause={state.cause}
          onRetry={props.onRetry}
        />
      ) : (
        <EmptyState
          variant="plain"
          title={
            props.record
              ? m(KIN_ENGINE_PAGE_COPY.gone)
              : m(state._tag === "gone" ? KIN_SPACE_COPY.gone : KIN_SPACE_COPY.noAccessTitle)
          }
          detail={
            props.record
              ? m(KIN_ENGINE_PAGE_COPY.goneDetail)
              : state._tag === "gone"
                ? m(KIN_SPACE_COPY.goneDetail)
                : gt`An owner can open it to you.`
          }
        />
      )}
    </KinWorkFrame>
  );
}
