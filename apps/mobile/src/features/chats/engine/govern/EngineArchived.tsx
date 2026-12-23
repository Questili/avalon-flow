import { useNavigation } from "@react-navigation/native";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import { AVALON_SPACE_COPY } from "@t3tools/client-runtime/avalon/avalonSpace";
import type { AvalonWorkReadState } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import { formatAvalonWhen, type AvalonEngineArchived } from "@t3tools/contracts";
import { useGT, useLocale, useMessages } from "gt-react-native";
import type { ReactNode } from "react";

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
import { useAvalonWorkZone, type AvalonWorkTarget } from "../../state/useAvalonWork";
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
  useEngineDraftWaits,
  useAvalonEngineArchive,
  useAvalonEngineOwner,
  useOpenEngineDraft,
} from "./useAvalonEngineGovern";

/** Archived engine Spaces for owners; empty and zero RPCs for everyone else. */
export function EngineArchivedSpaces(props: {
  readonly target: AvalonWorkTarget;
  readonly children: (spaces: ReadonlyArray<AvalonEngineArchived>) => ReactNode;
}) {
  return useAvalonEngineOwner(props.target.environmentId) ? (
    <OwnersArchived {...props} />
  ) : (
    props.children([])
  );
}

function OwnersArchived(props: {
  readonly target: AvalonWorkTarget;
  readonly children: (spaces: ReadonlyArray<AvalonEngineArchived>) => ReactNode;
}) {
  const { archived } = useAvalonEngineArchive(props.target);
  return props.children(archived._tag === "ready" ? archived.value.spaces : []);
}

/** Shared body for an archived Space, used on both a gone Space route and a live-archived clash. */
export function EngineArchivedBody(props: {
  readonly target: AvalonWorkTarget;
  readonly away: AvalonEngineArchived;
  readonly zone: string | null;
  readonly online: boolean;
  readonly archiveState: ReturnType<typeof useAvalonEngineArchive>;
  readonly onRestored: () => void;
  readonly onProblem?: () => void;
}) {
  const { target, away, online, archiveState } = props;
  const { may, busy, problem, clear, bringBack } = archiveState;
  const gt = useGT();
  const locale = useLocale();
  const waits = useEngineDraftWaits(target, away.space);
  const openDraft = useOpenEngineDraft(target);
  const blocked = governBlocked({ online, may, busy });
  const when = formatAvalonWhen(away.at, "dateYear", {
    zone: props.zone ?? undefined,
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
    if (outcome._tag === "open_draft") openDraft(away.space, outcome.draftId, "replace");
    else props.onRestored();
  };

  const askBringBack = (forceReplace = false) => {
    clear();
    const replacing = forceReplace || waits;
    void Dialog.confirm({
      title: gt`Bring ${{ name: away.name }} back?`,
      message: governArchivedLines(
        gt`Its records come back with it. If Spaces beside it changed meanwhile, it comes back as a draft to check first.`,
        away,
        {
          allGetBack: (role) => gt`Everyone on the team gets ${{ role }} back.`,
          getsBack: (person, role) => gt`${{ person }} gets ${{ role }} back.`,
          ...(replacing
            ? {
                replacesDraft: gt`If it comes back as a draft, the draft that is waiting now is replaced.`,
              }
            : {}),
        },
      ),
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
                label: gt`Replace draft`,
                pending: busy,
                onPress: () => askBringBack(true),
              },
            }
          : {})}
      />
      <ListSection title={gt`${{ name: away.name }} is archived`}>
        <ListRowLayout
          label={gt`Archived by ${{ by: away.by.name }}`}
          description={gt`Archived on ${{ when }}. Nobody can open it until it is back. Its records, versions and roles are kept.`}
        />
        {away.everyone.map((role) => (
          <ListRowLayout
            key={role}
            label={gt`Everyone`}
            description={gt`Gets ${{ role }} back when restored`}
          />
        ))}
        {away.people.map((one) => (
          <ListRowLayout
            key={`${one.id}:${one.role}`}
            label={one.name}
            description={gt`Gets ${{ role: one.role }} back when restored`}
          />
        ))}
      </ListSection>
      <Button
        fullWidth
        tone="primary"
        label={gt`Bring it back`}
        disabled={blocked}
        loading={busy}
        onPress={() => askBringBack()}
      />
    </>
  );
}

/**
 * Shown when a live Space route returns gone/refused: for owners, checks if the Space is archived
 * and offers Bring it back; for everyone else, renders the standard empty screen without asking.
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
    <PlainGone state={props.state} />
  );
}

function PlainGone(props: {
  readonly state: Extract<AvalonWorkReadState<unknown>, { readonly _tag: "gone" | "refused" }>;
}) {
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const gone = props.state._tag === "gone";
  return (
    <AvalonWorkFrame title="" onBack={() => navigation.goBack()}>
      <EmptyState
        variant="plain"
        title={m(gone ? AVALON_SPACE_COPY.gone : AVALON_SPACE_COPY.noAccessTitle)}
        detail={gone ? m(AVALON_SPACE_COPY.goneDetail) : gt`An owner can open it to you.`}
      />
    </AvalonWorkFrame>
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
  const { target, space } = props;
  const archiveState = useAvalonEngineArchive(target);
  const { archived, refresh } = archiveState;
  const { zone } = useAvalonWorkZone(target);
  const online = avalonHostLink(useAvalonHostAt(target.environmentId)) === "connected";
  const pull = useAvalonListPull(false, refresh);

  const view = governGoneArchiveState({ archived, space, online });

  if (view._tag === "offline")
    return (
      <AvalonWorkFrame title="" onBack={() => navigation.goBack()}>
        <Notice icon="wifi.slash" message={gt`You're offline. This opens when you're back.`} />
      </AvalonWorkFrame>
    );

  if (view._tag === "loading")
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
          title={gt`Couldn't load this`}
          cause={view.cause}
          onRetry={() => {
            retryAvalonAccess(target.environmentId);
            refresh();
          }}
        />
      </AvalonWorkFrame>
    );

  if (view._tag === "plain") return <PlainGone state={props.state} />;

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
        zone={zone}
        online={online}
        archiveState={archiveState}
        onRestored={props.onRestored}
      />
    </AvalonWorkFrame>
  );
}
