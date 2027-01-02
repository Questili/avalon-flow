import { avalonSpaceOrigin } from "@t3tools/client-runtime/avalon/engine/changeCopy";
import {
  avalonPlaceParts,
  type AvalonSpacePlace,
} from "@t3tools/client-runtime/avalon/engine/places";
import { AVALON_NOT_LIVE_YET } from "@t3tools/client-runtime/avalon/engine/drafts";
import { AVALON_NAV_ARCHIVED_LABEL } from "@t3tools/client-runtime/avalon/avalonNavCopy";
import { AVALON_SCREEN_COPY } from "@t3tools/client-runtime/avalon/avalonScreenCopy";
import { AVALON_READ_COPY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { useAvalonOfflinePage } from "@t3tools/client-runtime/avalon/react/useAvalonConnectionWords";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import { avalonWorkListView } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import { useGT, useLocale, useMessages, type M } from "gt-react-native";
import { useRef, type Ref } from "react";

import { EmptyState } from "../../../components/ui/EmptyState";
import { ListRow } from "../../../components/ui/ListRow";
import { ListSection } from "../../../components/ui/ListSection";
import { engineIcon } from "../engine/engineIcon";
import { EngineArchivedSpaces, type EngineArchivedRead } from "../engine/govern/EngineArchived";
import { retryAvalonAccess } from "../state/avalonClient";
import { useAvalonHostAt } from "../state/useAvalonHost";
import type { useAvalonPhoneDock } from "../state/useAvalonPhoneDock";
import type { AvalonWorkTarget } from "../state/useAvalonWork";
import { AvalonLoadFailed, AvalonLoadFailedRow } from "./AvalonLoadFailed";
import { AvalonWorkLoading, AvalonWorkStaleNotice } from "./AvalonWorkPieces";
import { useAvalonListPull } from "./useAvalonListPull";

type Dock = ReturnType<typeof useAvalonPhoneDock>;

/** What a Space's row says under its name: that it is paused, or the Spaces to be found in it. */
export function useAvalonPlaceDescription() {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  return (card: AvalonSpacePlace) => {
    if (card.paused) return { description: gt`Paused` };
    const parts = avalonPlaceParts(card, locale, m);
    const origin = avalonSpaceOrigin(
      m,
      card.spaces.find((one) => one.space === card.space)?.readyMade,
    );
    const description = [origin, parts].filter(Boolean).join(" · ");
    return description ? { description } : {};
  };
}

/**
 * Over a company's Spaces, or in their place: that they load, couldn't be read, aren't this
 * person's to see, may be behind, or that there are none.
 */
export function AvalonSpacesStatus(props: {
  readonly target: AvalonWorkTarget;
  readonly dock: Dock;
  /** Absent for someone who can't make one. */
  readonly onNew: (() => void) | null;
}) {
  const { dock, onNew } = props;
  const { environmentId } = props.target;
  const gt = useGT();
  const m = useMessages();
  const offlinePage = useAvalonOfflinePage();
  const { gap, stale } = avalonWorkListView(dock.state, {
    count: dock.places.length + dock.drafts.length,
    offline: avalonHostLink(useAvalonHostAt(environmentId)) === "offline",
  });
  const again = () => {
    retryAvalonAccess(environmentId);
    void dock.refresh();
  };
  return (
    <>
      {stale ? <AvalonWorkStaleNotice environmentId={environmentId} onRetry={again} /> : null}
      {gap === null ? null : gap === "loading" ? (
        <AvalonWorkLoading label={gt`Loading spaces`} />
      ) : gap === "failed" ? (
        <AvalonLoadFailed
          title={gt`Couldn't load your Spaces`}
          cause={dock.state._tag === "failed" ? dock.state.cause : null}
          onRetry={again}
        />
      ) : gap === "empty" ? (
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
      ) : (
        <EmptyState variant="plain" {...GAP_COPY[gap](m, offlinePage)} />
      )}
    </>
  );
}

const GAP_COPY = {
  offline: (m: M, page: ReturnType<typeof useAvalonOfflinePage>) => ({
    title: m(page.title),
    detail: m(page.detail),
  }),
  refused: (m: M) => ({
    title: m(AVALON_READ_COPY.refused),
    detail: m(AVALON_READ_COPY.refusedHelp),
  }),
  device: (m: M) => ({
    title: m(AVALON_READ_COPY.device),
    detail: m(AVALON_READ_COPY.refusedHelp),
  }),
  gone: (m: M) => ({
    title: m(AVALON_READ_COPY.gone),
    detail: m(AVALON_READ_COPY.refusedHelp),
  }),
};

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

export function AvalonSpacesArchived({
  target,
  saysFailed,
  ref,
  onOpen,
}: {
  readonly target: AvalonWorkTarget;
  /** The live ones are here: when neither could be read, saying it once is enough. */
  readonly saysFailed: boolean;
  readonly ref?: Ref<EngineArchivedRead>;
  readonly onOpen: (space: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  return (
    <EngineArchivedSpaces target={target} ref={ref}>
      {(archived, failed) =>
        failed !== null ? (
          saysFailed ? (
            <ListSection title={m(AVALON_NAV_ARCHIVED_LABEL)}>
              <AvalonLoadFailedRow
                title={gt`Couldn't load the archived Spaces`}
                cause={failed.cause}
                onRetry={failed.retry}
              />
            </ListSection>
          ) : null
        ) : archived.length > 0 ? (
          <ListSection
            title={m(AVALON_NAV_ARCHIVED_LABEL)}
            footer={gt`Open an archived space to restore it.`}
          >
            {archived.map((space) => (
              <ListRow
                key={space.space}
                icon={engineIcon(space.icon)}
                label={space.name}
                onPress={() => onOpen(space.space)}
              />
            ))}
          </ListSection>
        ) : null
      }
    </EngineArchivedSpaces>
  );
}

/** The live Spaces and the archived ones, read again by one pull. */
export function useAvalonSpacesPull(dock: Dock) {
  const archived = useRef<EngineArchivedRead>(null);
  const pull = useAvalonListPull(false, () =>
    Promise.all([dock.refresh(), archived.current?.refresh()]),
  );
  return { archived, pull };
}
