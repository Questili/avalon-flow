import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import {
  AVALON_TEAM_COPY,
  AVALON_INVITE_PHONE_NOTE,
  AVALON_INVITE_PUBLIC_HTTP_NOTE,
  AVALON_INVITE_QR_COPY,
  avalonInviteLinkCopy,
  avalonInviteLiveState,
  avalonInvitePerson,
  avalonInviteSharePayload,
  avalonInviteTargetJoined,
  avalonShareLink,
  type AvalonMadeInvite,
  type AvalonTeamEdits,
  type AvalonTeamList,
  AVALON_TEAM_ADD_COPY,
} from "@t3tools/client-runtime/avalon/avalonTeam";
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonInviteId } from "@t3tools/contracts/avalonPeople";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useEffectEvent, useState } from "react";
import { Platform, Share, View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import * as Dialog from "../../../components/ui/Dialog";
import { EmptyState } from "../../../components/ui/EmptyState";
import { ErrorBanner } from "../../../components/ui/ErrorBanner";
import { ListSection } from "../../../components/ui/ListSection";
import { useNowMinuteMs } from "../../../lib/clock";
import { tryCopyTextWithHaptic } from "../../../lib/copyTextWithHaptic";
import { environmentSession } from "../../../state/session";
import { useAvalonPreventRemove } from "../avalonFormNavigation";
import { avalonInviteLinkUnsaved, avalonShareConfirmsSave } from "../avalonLeaveGuards";
import { useAvalonPublicUrl } from "../state/avalonChatOnly";
import { EnginePersonSpaces } from "../engine/govern/EnginePersonSpaces";
import { AvalonQrCode } from "./AvalonQrCode";

/**
 * A teammate's link, shown once with QR code, copy, share sheet, and live join status. The caller
 * holds the invite in its own state, so leaving the screen is the last anyone sees of it.
 */
export function AvalonInviteLink(props: {
  readonly invite: AvalonMadeInvite;
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly list: AvalonTeamList | null;
  readonly edits: AvalonTeamEdits;
  readonly workspaceName?: string | null | undefined;
  readonly inviterName?: string | null | undefined;
  /** Reports whether an active unsaved invite link still requires a leave guard. */
  readonly onUnsavedChange?: (unsaved: boolean) => void;
}) {
  const { invite } = props;
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const connection = Option.getOrNull(
    useAtomValue(environmentSession.preparedConnectionValueAtom(props.environmentId)),
  );
  const publicUrl = useAvalonPublicUrl(props.environmentId);
  const nowMs = useNowMinuteMs();
  const [seenInviteId, setSeenInviteId] = useState<AvalonInviteId | null>(null);
  const inList = props.list?.invites.some((held) => held.inviteId === invite.inviteId) ?? false;
  if (inList && seenInviteId !== invite.inviteId) setSeenInviteId(invite.inviteId);
  const seen = inList || seenInviteId === invite.inviteId;
  const [targetWasJoined] = useState(() => avalonInviteTargetJoined(invite, props.list));
  const liveState = avalonInviteLiveState({
    invite,
    list: props.list,
    edits: props.edits,
    seen,
    targetWasJoined,
    nowMs,
  });
  const [copied, setCopied] = useState(false);
  const [shared, setShared] = useState(false);
  const unsaved = avalonInviteLinkUnsaved({
    liveState,
    hasConnection: connection !== null,
    copied,
    shared,
  });
  const reportUnsaved = useEffectEvent((next: boolean) => props.onUnsavedChange?.(next));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps parent AppBar swipe-back guard aligned when the invite joins, expires, or disconnects
  useEffect(() => {
    reportUnsaved(unsaved);
    return () => reportUnsaved(false);
  }, [unsaved]);
  useAvalonPreventRemove(unsaved, ({ data }) => {
    Dialog.alert(
      gt`Leave without sharing this link?`,
      gt`Avalon Flow won't show this invite link again once you leave.`,
      [
        { text: gt`Stay`, style: "cancel" },
        {
          text: gt`Leave anyway`,
          style: "destructive",
          onPress: () => navigation.dispatch(data.action),
        },
      ],
      { cancelable: true },
    );
  });
  const copy = avalonInviteLinkCopy(invite);
  if (liveState === "joined") {
    const person = avalonInvitePerson(invite, props.list);
    return (
      <>
        <EmptyState
          variant="plain"
          title={AVALON_INVITE_QR_COPY.joinedTitle(invite.displayName, m)}
          detail={AVALON_INVITE_QR_COPY.joinedDetail(invite.displayName, m)}
        />
        {person === undefined ? null : (
          <EnginePersonSpaces
            target={{ environmentId: props.environmentId, orgId: props.orgId }}
            person={person.personId}
            name={person.displayName}
          />
        )}
      </>
    );
  }
  if (liveState === "expired" || liveState === "used") {
    return (
      <EmptyState
        variant="plain"
        title={m(AVALON_INVITE_QR_COPY.expiredTitle)}
        detail={m(
          liveState === "used"
            ? AVALON_INVITE_QR_COPY.usedDetail
            : AVALON_INVITE_QR_COPY.expiredDetail,
        )}
      />
    );
  }
  if (connection === null) {
    return <ErrorBanner message={AVALON_TEAM_ADD_COPY.linkDropped(invite.displayName)} />;
  }
  const { link, note, scannable } = avalonShareLink(
    { publicUrl, httpBaseUrl: connection.httpBaseUrl },
    invite.secret,
  );
  const sharePayload = avalonInviteSharePayload(
    {
      link,
      displayName: invite.displayName,
      workspaceName: invite.companyName ?? props.workspaceName,
      inviterName: props.inviterName,
    },
    m,
  );
  return (
    <>
      <View className="gap-2 px-2">
        <Text textRole="title" accessibilityRole="header" className="font-t3-bold text-foreground">
          {copy.title}
        </Text>
        <Text textRole="body" className="text-foreground-muted">
          {copy.detail}
        </Text>
      </View>
      {scannable ? (
        <ListSection>
          <View className="items-center gap-3 px-4 py-5">
            <AvalonQrCode value={link} size={200} />
            <Text textRole="footnote" className="text-center text-foreground-muted">
              {m(AVALON_INVITE_QR_COPY.scan)}
            </Text>
            <Text textRole="footnote" className="text-center text-foreground-muted">
              {m(AVALON_INVITE_QR_COPY.waiting)}
            </Text>
          </View>
        </ListSection>
      ) : null}
      {note === null ? null : (
        <Text textRole="footnote" className="px-4 text-warning-foreground">
          {m(note)}
        </Text>
      )}
      <ListSection
        footer={note === AVALON_INVITE_PUBLIC_HTTP_NOTE ? undefined : AVALON_INVITE_PHONE_NOTE}
      >
        <View className="px-4 py-3">
          <Text
            textRole="body"
            selectable
            accessibilityLabel={AVALON_TEAM_COPY.inviteLinkFor(invite.displayName)}
            className="text-foreground"
          >
            {link}
          </Text>
        </View>
      </ListSection>
      <View className="gap-3">
        <Button
          tone="primary"
          icon="square.and.arrow.up"
          label="Share link"
          // Closing the share sheet without sending is not a failure.
          onPress={() =>
            void Share.share({
              title: sharePayload.title,
              message: sharePayload.message,
            })
              .then((outcome) => {
                if (
                  avalonShareConfirmsSave({
                    platformOs: Platform.OS,
                    action: outcome?.action,
                    dismissedAction: Share.dismissedAction,
                  })
                ) {
                  setShared(true);
                }
              })
              .catch(() => undefined)
          }
        />
        <Button
          tone="secondary"
          icon={copied ? "checkmark" : "doc.on.doc"}
          label={copied ? "Copied" : "Copy link"}
          onPress={() =>
            void tryCopyTextWithHaptic(link, { target: "invite link" }).then((ok) => {
              if (ok) setCopied(true);
            })
          }
        />
      </View>
    </>
  );
}
