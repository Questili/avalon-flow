import { Blobatar } from "@blobatar/react-native";
import {
  kinGroupCluster,
  kinInitials,
  kinInitialsFontSize,
  kinInitialsTone,
} from "@t3tools/client-runtime/kin/kinFaces";
import { kinPersonSeed } from "@t3tools/client-runtime/kin/kinProfiles";
import type { KinAvatarView } from "@t3tools/client-runtime/kin/kinScreenState";
import { Image } from "expo-image";
import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { useAssetUrl } from "../../../state/assets";
import { useKinHostProfiles } from "../state/useKinProfiles";
import { KinAgentFace, KinFittedBlobatar, type KinFace } from "./KinAgentFace";

// `bar` matches the navigation bar's round back button, so a chat's face reads beside it.
const SIZE = { mini: 18, small: 28, bar: 44, regular: 40, large: 48, profile: 88 } as const;

/**
 * Who a chat is with. A person is the picture they chose, else their initials; an agent is the
 * blobatar for its stable id, and a group is a few of its members. With `face`, an agent's face
 * shows what it is doing.
 */
export function KinAvatar(props: {
  readonly avatar: KinAvatarView;
  /** `mini` leads an author line; `bar` sits beside a chat's title; `large` heads a details sheet. */
  readonly size?: keyof typeof SIZE;
  /** An agent's state on an open chat; without it the face is still, as in every list. */
  readonly face?: KinFace | undefined;
}) {
  const size = SIZE[props.size ?? "regular"];
  const { avatar } = props;
  if (avatar.kind === "agent") {
    // People and groups are circles; an agent sits in a squircle, so who is software reads at a glance.
    const inner = Math.round(size * AGENT_INSET);
    return (
      <View
        accessible={false}
        importantForAccessibility="no-hide-descendants"
        className="items-center justify-center border border-border-subtle bg-subtle"
        style={{
          width: size,
          height: size,
          borderRadius: Math.round(size * 0.28),
          borderCurve: "continuous",
        }}
      >
        {props.face !== undefined ? (
          <KinAgentFace seed={avatar.seed} size={inner} face={props.face} />
        ) : props.size === "bar" ? (
          <KinFittedBlobatar seed={avatar.seed} size={inner} />
        ) : (
          <Blobatar name={avatar.seed} size={inner} />
        )}
      </View>
    );
  }
  return (
    <View accessible={false} importantForAccessibility="no-hide-descendants">
      {avatar.kind === "person" ? (
        <KinPersonAvatar avatar={avatar} size={size} />
      ) : (
        <KinGroupAvatar avatar={avatar} size={size} />
      )}
    </View>
  );
}

// The face inside an agent's squircle, so its body never touches the frame.
const AGENT_INSET = 0.84;

/**
 * A group is a muted circle holding a few of its members' own still pictures (`kinGroupCluster`),
 * else the people symbol. The circle clips, so a face's ring never spills past it.
 */
function KinGroupAvatar(props: { readonly avatar: KinAvatarView; readonly size: number }) {
  const { size } = props;
  const cluster = kinGroupCluster(props.avatar, size);
  if (cluster === null)
    return (
      <View
        className="items-center justify-center rounded-full bg-grouped-card"
        style={{ width: size, height: size }}
      >
        <SymbolView
          name="person.2"
          size={Math.round(size * 0.55)}
          tintColorClassName="accent-icon"
          type="monochrome"
        />
      </View>
    );
  const ring = size / 32;
  return (
    <View
      className="bg-grouped-card"
      style={{ width: size, height: size, borderRadius: size / 2, overflow: "hidden" }}
    >
      {cluster.slots.map(({ x, y, diameter, member }) => {
        const inner = diameter * size;
        const outer = inner + ring * 2;
        return (
          <View
            key={member?.seed ?? "more"}
            className="absolute items-center justify-center rounded-full bg-grouped-card"
            style={{
              left: x * size - outer / 2,
              top: y * size - outer / 2,
              width: outer,
              height: outer,
            }}
          >
            {member === null ? (
              <View
                className="items-center justify-center rounded-full bg-card"
                style={{ width: inner, height: inner }}
              >
                <Text
                  allowFontScaling={false}
                  numberOfLines={1}
                  className="font-t3-bold tabular-nums text-foreground-muted"
                  style={{ fontSize: kinInitialsFontSize(cluster.more, inner), lineHeight: inner }}
                >
                  {cluster.more}
                </Text>
              </View>
            ) : member.kind === "person" ? (
              <KinPersonAvatar avatar={member} size={inner} />
            ) : (
              <KinFittedBlobatar seed={member.seed} size={inner} />
            )}
          </View>
        );
      })}
    </View>
  );
}

function KinPersonAvatar(props: { readonly avatar: KinAvatarView; readonly size: number }) {
  const { size } = props;
  const { environmentId, profiles } = useKinHostProfiles();
  const profile = profiles.find((one) => kinPersonSeed(one.personId) === props.avatar.seed);
  const pictureId = profile?.pictureId ?? null;
  const url = useAssetUrl(
    pictureId === null ? null : environmentId,
    pictureId === null
      ? null
      : { _tag: "attachment", attachmentId: pictureId, fileName: "picture" },
  );
  // The circle clips the picture, and the picture is rounded too: an Image's own borderRadius
  // didn't clip a non-square photo on iOS, and a parent's clip alone may not on Android.
  if (url !== null)
    return (
      <View
        testID="kin-avatar-picture"
        style={{ width: size, height: size, borderRadius: size / 2, overflow: "hidden" }}
      >
        <Image
          source={{ uri: url }}
          style={{ width: size, height: size, borderRadius: size / 2 }}
          contentFit="cover"
          recyclingKey={url}
          cachePolicy="memory-disk"
        />
      </View>
    );
  // Until the org's profiles load, a person with no name on the row is their colour alone.
  const name = profile?.displayName ?? props.avatar.name;
  const letters = name === undefined ? null : kinInitials(name);
  return (
    <View
      className="items-center justify-center"
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: kinInitialsTone(props.avatar.seed),
      }}
    >
      {letters === null ? null : (
        <Text
          allowFontScaling={false}
          numberOfLines={1}
          className="font-t3-bold text-white"
          style={{ fontSize: kinInitialsFontSize(letters, size), lineHeight: size }}
        >
          {letters}
        </Text>
      )}
    </View>
  );
}
