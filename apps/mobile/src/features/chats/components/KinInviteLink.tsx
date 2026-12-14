import { useAtomValue } from "@effect/atom-react";
import {
  KIN_TEAM_COPY,
  KIN_INVITE_PHONE_NOTE,
  KIN_INVITE_PUBLIC_HTTP_NOTE,
  KIN_INVITE_QR_COPY,
  kinInviteLinkCopy,
  kinInviteLiveState,
  kinInviteSharePayload,
  kinInviteTargetJoined,
  kinShareLink,
  type KinMadeInvite,
  type KinTeamEdits,
  type KinTeamList,
  KIN_TEAM_ADD_COPY,
} from "@t3tools/client-runtime/kin/kinTeam";
import type { EnvironmentId, KinInviteId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { useMessages } from "gt-react-native";
import { useState } from "react";
import { Share, View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { EmptyState } from "../../../components/ui/EmptyState";
import { ErrorBanner } from "../../../components/ui/ErrorBanner";
import { ListSection } from "../../../components/ui/ListSection";
import { useNowMinuteMs } from "../../../lib/clock";
import { tryCopyTextWithHaptic } from "../../../lib/copyTextWithHaptic";
import { environmentSession } from "../../../state/session";
import { useKinPublicUrl } from "../state/kinChatOnly";
import { KinQrCode } from "./KinQrCode";

/**
 * A teammate's link, shown once with QR code, copy, share sheet, and live join status. The caller
 * holds the invite in its own state, so leaving the screen is the last anyone sees of it.
 */
export function KinInviteLink(props: {
  readonly invite: KinMadeInvite;
  readonly environmentId: EnvironmentId;
  readonly list: KinTeamList | null;
  readonly edits: KinTeamEdits;
  readonly workspaceName?: string | null | undefined;
  readonly inviterName?: string | null | undefined;
}) {
  const { invite } = props;
  const m = useMessages();
  const connection = Option.getOrNull(
    useAtomValue(environmentSession.preparedConnectionValueAtom(props.environmentId)),
  );
  const publicUrl = useKinPublicUrl(props.environmentId);
  const nowMs = useNowMinuteMs();
  const [seenInviteId, setSeenInviteId] = useState<KinInviteId | null>(null);
  const inList = props.list?.invites.some((held) => held.inviteId === invite.inviteId) ?? false;
  if (inList && seenInviteId !== invite.inviteId) setSeenInviteId(invite.inviteId);
  const seen = inList || seenInviteId === invite.inviteId;
  const [targetWasJoined] = useState(() => kinInviteTargetJoined(invite, props.list));
  const liveState = kinInviteLiveState({
    invite,
    list: props.list,
    edits: props.edits,
    seen,
    targetWasJoined,
    nowMs,
  });
  const [copied, setCopied] = useState(false);
  const copy = kinInviteLinkCopy(invite);
  if (liveState === "joined") {
    return (
      <EmptyState
        variant="plain"
        title={KIN_INVITE_QR_COPY.joinedTitle(invite.displayName, m)}
        detail={KIN_INVITE_QR_COPY.joinedDetail(invite.displayName, m)}
      />
    );
  }
  if (liveState === "expired" || liveState === "used") {
    return (
      <EmptyState
        variant="plain"
        title={m(KIN_INVITE_QR_COPY.expiredTitle)}
        detail={m(
          liveState === "used" ? KIN_INVITE_QR_COPY.usedDetail : KIN_INVITE_QR_COPY.expiredDetail,
        )}
      />
    );
  }
  if (connection === null) {
    return <ErrorBanner message={KIN_TEAM_ADD_COPY.linkDropped(invite.displayName)} />;
  }
  const { link, note, scannable } = kinShareLink(
    { publicUrl, httpBaseUrl: connection.httpBaseUrl },
    invite.secret,
  );
  const sharePayload = kinInviteSharePayload(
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
            <KinQrCode value={link} size={200} />
            <Text textRole="footnote" className="text-center text-foreground-muted">
              {m(KIN_INVITE_QR_COPY.scan)}
            </Text>
            <Text textRole="footnote" className="text-center text-foreground-muted">
              {m(KIN_INVITE_QR_COPY.waiting)}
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
        footer={note === KIN_INVITE_PUBLIC_HTTP_NOTE ? undefined : KIN_INVITE_PHONE_NOTE}
      >
        <View className="px-4 py-3">
          <Text
            textRole="body"
            selectable
            accessibilityLabel={KIN_TEAM_COPY.inviteLinkFor(invite.displayName)}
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
            }).catch(() => undefined)
          }
        />
        <Button
          tone="secondary"
          icon={copied ? "checkmark" : "doc.on.doc"}
          label={copied ? "Copied" : "Copy link"}
          onPress={() =>
            void tryCopyTextWithHaptic(link, { target: "invite link" }).then(setCopied)
          }
        />
      </View>
    </>
  );
}
