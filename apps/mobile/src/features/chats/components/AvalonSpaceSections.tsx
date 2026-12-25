import {
  avalonPlaceParts,
  type AvalonSpacePlace,
} from "@t3tools/client-runtime/avalon/engine/places";
import { AVALON_NOT_LIVE_YET } from "@t3tools/client-runtime/avalon/engine/drafts";
import { AVALON_NAV_ARCHIVED_LABEL } from "@t3tools/client-runtime/avalon/avalonNavCopy";
import { AVALON_SCREEN_COPY } from "@t3tools/client-runtime/avalon/avalonScreenCopy";
import { AVALON_SPACE_COPY } from "@t3tools/client-runtime/avalon/avalonSpace";
import { useGT, useLocale, useMessages } from "gt-react-native";

import { EmptyState } from "../../../components/ui/EmptyState";
import { ListRow } from "../../../components/ui/ListRow";
import { ListSection } from "../../../components/ui/ListSection";
import { engineIcon } from "../engine/engineIcon";
import { EngineArchivedSpaces } from "../engine/govern/EngineArchived";
import type { useAvalonPhoneDock } from "../state/useAvalonPhoneDock";
import type { AvalonWorkTarget } from "../state/useAvalonWork";
import { AvalonLoadFailed } from "./AvalonLoadFailed";
import { AvalonWorkLoading } from "./AvalonWorkPieces";

type Dock = ReturnType<typeof useAvalonPhoneDock>;

/** What a Space's row says under its name: that it is paused, or the Spaces to be found in it. */
export function useAvalonPlaceDescription() {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  return (card: AvalonSpacePlace) => {
    if (card.paused) return { description: gt`Paused` };
    const parts = avalonPlaceParts(card, locale, m);
    return parts === null ? {} : { description: parts };
  };
}

/** A company's Spaces once they are here; until then that they load, failed, or that there are none. */
export function AvalonSpacesLoaded(props: {
  readonly dock: Dock;
  /** Absent for someone who can't make one. */
  readonly onNew: (() => void) | null;
  readonly children: React.ReactNode;
}) {
  const { dock, onNew } = props;
  const gt = useGT();
  const m = useMessages();
  if (dock.loading) return <AvalonWorkLoading label={gt`Loading spaces`} />;
  if (dock.state._tag === "failed") {
    return (
      <AvalonLoadFailed
        title={m(AVALON_SPACE_COPY.loadFailed)}
        cause={dock.state.cause}
        onRetry={dock.refresh}
      />
    );
  }
  if (dock.places.length > 0 || dock.drafts.length > 0) return props.children;
  return (
    <EmptyState
      variant="plain"
      title={m(AVALON_SCREEN_COPY.noSpacesYetLower)}
      detail={
        onNew === null
          ? gt`An owner can make one for whatever your team works on.`
          : gt`A Space keeps track of whatever your team works on.`
      }
      {...(onNew === null ? {} : { actionLabel: gt`New Space`, onAction: onNew })}
    />
  );
}

/** Drafts, for the owners who see them. */
export function AvalonSpaceDrafts(props: {
  readonly dock: Dock;
  readonly onOpen: (draft: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  if (props.dock.drafts.length === 0) return null;
  return (
    <ListSection title={m(AVALON_NOT_LIVE_YET)} footer={gt`Only owners see these.`}>
      {props.dock.drafts.map((draft) => (
        <ListRow
          key={draft.draftId}
          icon={engineIcon(draft.icon)}
          label={draft.name}
          onPress={() => props.onOpen(draft.draftId)}
        />
      ))}
    </ListSection>
  );
}

export function AvalonSpacesArchived(props: {
  readonly target: AvalonWorkTarget;
  readonly onOpen: (space: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  return (
    <EngineArchivedSpaces target={props.target}>
      {(archived) =>
        archived.length > 0 ? (
          <ListSection
            title={m(AVALON_NAV_ARCHIVED_LABEL)}
            footer={gt`Open an archived space to restore it.`}
          >
            {archived.map((space) => (
              <ListRow
                key={space.space}
                icon={engineIcon(space.icon)}
                label={space.name}
                onPress={() => props.onOpen(space.space)}
              />
            ))}
          </ListSection>
        ) : null
      }
    </EngineArchivedSpaces>
  );
}
