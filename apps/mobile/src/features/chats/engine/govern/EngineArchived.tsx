import { AVALON_ENGINE_MANAGE_COPY } from "@t3tools/client-runtime/avalon/engine/manageCopy";
import { StackActions, useNavigation } from "@react-navigation/native";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import { AVALON_SPACE_COPY } from "@t3tools/client-runtime/avalon/avalonSpace";
import type { AvalonWorkReadState } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import type { AvalonEngineArchived } from "@t3tools/contracts/avalonEngine";
import { formatAvalonWhen } from "@t3tools/contracts/avalonWhen";
import { useGT, useLocale, useMessages } from "gt-react-native";
import {
  type ComponentProps,
  type ReactNode,
  type Ref,
  useImperativeHandle,
  useState,
} from "react";

import { Button } from "../../../../components/ui/Button";
import * as Dialog from "../../../../components/ui/Dialog";
import { EmptyState } from "../../../../components/ui/EmptyState";
import { ListRowLayout } from "../../../../components/ui/ListRowLayout";
import { ListSection } from "../../../../components/ui/ListSection";
import { Notice } from "../../../../components/ui/Notice";
import { AvalonLoadFailed } from "../../components/AvalonLoadFailed";
import { AvalonSkeletonStatus, AvalonWorkRowSkeletons } from "../../components/AvalonSkeletons";
import { AvalonWorkFrame } from "../../components/AvalonWorkPieces";
import { useAvalonListPull } from "../../components/useAvalonListPull";
import { avalonHaptics } from "../../avalonHaptics";
import { retryAvalonAccess } from "../../state/avalonClient";
import { useAvalonHostAt } from "../../state/useAvalonHost";
import type { AvalonWorkTarget } from "../../state/useAvalonWork";
import { engineLocale } from "../enginePage";
import { GovernNotice } from "./EngineGovernParts";
import {
  governArchivedLines,
  governBlocked,
  governBringBackOutcome,
  governGoneArchiveState,
  governIsDraftClash,
} from "./governState";
import {
  useAvalonAskToOpen,
  useEngineDraftWaits,
  useAvalonEngineArchive,
  useAvalonEngineOwner,
} from "./useAvalonEngineGovern";

/** Reads the archived Spaces again, for a page that pulls them with its own list. */
export interface EngineArchivedRead {
  readonly refresh: () => Promise<void>;
}
interface ArchivedSpacesProps {
  readonly target: AvalonWorkTarget;
  readonly ref?: Ref<EngineArchivedRead> | undefined;
  readonly children: (
    spaces: ReadonlyArray<AvalonEngineArchived>,
    /** They couldn't be read, so none here doesn't mean none. */
    failed: { readonly cause: unknown; readonly retry: () => void } | null,
  ) => ReactNode;
}

/** Archived engine Spaces for owners; empty and zero RPCs for everyone else. */
export function EngineArchivedSpaces({ target, ref, children }: ArchivedSpacesProps) {
  return useAvalonEngineOwner(target.environmentId) ? (
    <OwnersArchived target={target} ref={ref}>
      {children}
    </OwnersArchived>
  ) : (
    children([], null)
  );
}

function OwnersArchived({ target, ref, children }: ArchivedSpacesProps) {
  const { archived, refresh } = useAvalonEngineArchive(target);
  useImperativeHandle(ref, () => ({ refresh }), [refresh]);
  return children(
    archived._tag === "ready" ? archived.value.spaces : [],
    archived._tag === "failed" ? { cause: archived.cause, retry: refresh } : null,
  );
}

/** Shared body for an archived Space, used on both a gone Space route and a live-archived clash. */
export function EngineArchivedBody(props: {
  readonly target: AvalonWorkTarget;
  readonly away: AvalonEngineArchived;
  readonly online: boolean;
  readonly archiveState: ReturnType<typeof useAvalonEngineArchive>;
  readonly onRestored: () => void;
  readonly onProblem?: () => void;
}) {
  const { target, away, online, archiveState } = props;
  const { may, busy, problem, clear, bringBack } = archiveState;
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const waits = useEngineDraftWaits(target, away.space);
  const navigation = useNavigation();
  const blocked = governBlocked({ online, may, busy });
  const when = formatAvalonWhen(away.at, "dateYear", {
    locale: engineLocale(locale),
  });

  const runBringBack = async (overDraft: boolean) => {
    if (busy) return;
    const outcome = governBringBackOutcome(await bringBack(away.space, overDraft));
    if (outcome._tag === "failed") {
      avalonHaptics.error();
      props.onProblem?.();
      return;
    }
    avalonHaptics.success();
    if (outcome._tag === "open_draft")
      navigation.dispatch(
        StackActions.replace("AvalonEngine", {
          ...target,
          space: away.space,
          draft: outcome.draftId,
        }),
      );
    else props.onRestored();
  };

  const askBringBack = (forceReplace = false) => {
    clear();
    const replacing = forceReplace || waits;
    void Dialog.confirm({
      title: gt`Bring ${{ name: away.name }} back?`,
      message: governArchivedLines(m(AVALON_ENGINE_MANAGE_COPY.bringBackDetail), away, {
        allGetBack: (role) => m(AVALON_ENGINE_MANAGE_COPY.everyoneGetsBack(role)),
        getsBack: (person, role) => gt`${{ person }} gets ${{ role }} back.`,
        ...(replacing
          ? {
              replacesDraft: m(AVALON_ENGINE_MANAGE_COPY.bringBackReplaces),
            }
          : {}),
      }),
      confirmText: gt({ context: "button, brings an archived Space back" })`Bring back`,
      onConfirm: () => void runBringBack(replacing),
    });
  };

  const draftClash = governIsDraftClash(problem);

  return (
    <>
      <GovernNotice
        online={online}
        may={may}
        problem={problem}
        onDismiss={clear}
        {...(draftClash && !blocked
          ? {
              problemAction: {
                label: m(AVALON_ENGINE_MANAGE_COPY.bringItBack),
                pending: busy,
                onPress: () => askBringBack(true),
              },
            }
          : {})}
      />
      <ListSection title={gt`${{ name: away.name }} is archived`}>
        <ListRowLayout label={gt`Archived by ${{ by: away.by.name }}`} description={when} />
        {away.quiet === undefined ? null : (
          <ListRowLayout label={m(AVALON_ENGINE_MANAGE_COPY.quietSince(away.quiet))} />
        )}
      </ListSection>
      <Button
        fullWidth
        tone="primary"
        label={m(AVALON_ENGINE_MANAGE_COPY.bringItBack)}
        disabled={blocked}
        loading={busy}
        onPress={() => askBringBack()}
      />
    </>
  );
}

/**
 * Shown when a live Space route returns gone/refused: for owners, checks if the Space is archived
 * and offers Bring it back; everyone else can ask the owners for it.
 */
export function EngineGoneScreen(props: {
  readonly target: AvalonWorkTarget;
  readonly space: string;
  readonly state: Extract<AvalonWorkReadState<unknown>, { readonly _tag: "gone" | "refused" }>;
  readonly onRestored: () => void;
}) {
  return useAvalonEngineOwner(props.target.environmentId) ? (
    <OwnersGone {...props} />
  ) : (
    <ClosedSpace target={props.target} space={props.space} owner={false} />
  );
}

function ClosedSpace(props: ComponentProps<typeof EngineAskToOpen>) {
  const navigation = useNavigation();
  return (
    <AvalonWorkFrame title="" onBack={() => navigation.goBack()}>
      <EngineAskToOpen {...props} />
    </AvalonWorkFrame>
  );
}

/** A Space that is closed to this person, or was never there: they are told the same, and can ask. */
export function EngineAskToOpen(props: {
  readonly target: AvalonWorkTarget;
  readonly space: string;
  /** Nothing is closed to an owner, so for them it is gone. */
  readonly owner: boolean;
}) {
  const m = useMessages();
  const { may, busy, problem, asked, ask } = useAvalonAskToOpen(props.target, props.space);
  const online = avalonHostLink(useAvalonHostAt(props.target.environmentId)) === "connected";
  if (props.owner)
    return (
      <EmptyState
        variant="plain"
        title={m(AVALON_SPACE_COPY.gone)}
        detail={m(AVALON_SPACE_COPY.goneDetail)}
      />
    );
  return (
    <EmptyState
      variant="plain"
      title={m(AVALON_SPACE_COPY.noAccessTitle)}
      detail={
        problem ?? m(asked ? AVALON_SPACE_COPY.askedToOpen : AVALON_SPACE_COPY.noAccessDetail)
      }
      action={
        asked ? undefined : (
          <Button
            tone="primary"
            label={m(AVALON_SPACE_COPY.askToOpen)}
            disabled={!online || !may}
            loading={busy}
            onPress={() => void ask()}
          />
        )
      }
    />
  );
}

function OwnersGone(props: {
  readonly target: AvalonWorkTarget;
  readonly space: string;
  readonly state: Extract<AvalonWorkReadState<unknown>, { readonly _tag: "gone" | "refused" }>;
  readonly onRestored: () => void;
}) {
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const { target, space } = props;
  const archiveState = useAvalonEngineArchive(target);
  const { archived, refresh } = archiveState;
  const online = avalonHostLink(useAvalonHostAt(target.environmentId)) === "connected";
  const pull = useAvalonListPull(false, refresh);
  // Off the archive's list before its page is read again, when nothing else says that it is there.
  const [restored, setRestored] = useState(false);

  const view = governGoneArchiveState({ archived, space, online });

  if (view._tag === "offline")
    return (
      <AvalonWorkFrame title="" onBack={() => navigation.goBack()}>
        <Notice icon="wifi.slash" message={m(AVALON_ENGINE_MANAGE_COPY.offlineOpensLater)} />
      </AvalonWorkFrame>
    );

  if (view._tag === "loading" || (restored && view._tag === "plain"))
    return (
      <AvalonWorkFrame title="" onBack={() => navigation.goBack()}>
        <AvalonSkeletonStatus label={gt`Loading`}>
          <AvalonWorkRowSkeletons />
        </AvalonSkeletonStatus>
      </AvalonWorkFrame>
    );

  if (view._tag === "failed")
    return (
      <AvalonWorkFrame title="" onBack={() => navigation.goBack()}>
        <AvalonLoadFailed
          title={m(AVALON_ENGINE_MANAGE_COPY.loadFailed)}
          cause={view.cause}
          onRetry={() => {
            retryAvalonAccess(target.environmentId);
            refresh();
          }}
        />
      </AvalonWorkFrame>
    );

  if (view._tag === "plain") return <ClosedSpace target={target} space={space} owner />;

  return (
    <AvalonWorkFrame
      title={view.away.name}
      onBack={() => navigation.goBack()}
      pull={pull}
      showTop={archiveState.problem}
    >
      <EngineArchivedBody
        target={target}
        away={view.away}
        online={online}
        archiveState={archiveState}
        onRestored={() => {
          setRestored(true);
          props.onRestored();
        }}
      />
    </AvalonWorkFrame>
  );
}
