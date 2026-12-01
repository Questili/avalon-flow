import { Blobatar } from "@blobatar/react-native";
import {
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
  return (
    <View accessible={false} importantForAccessibility="no-hide-descendants">
      {avatar.kind === "person" ? (
        <KinPersonAvatar avatar={avatar} size={size} />
      ) : avatar.kind === "group" ? (
        <KinGroupAvatar avatar={avatar} size={size} />
      ) : avatar.kind === "agent" && props.face !== undefined ? (
        <KinAgentFace seed={avatar.seed} size={size} face={props.face} />
      ) : props.size === "bar" ? (
        <KinFittedBlobatar seed={avatar.seed} size={size} />
      ) : (
        <Blobatar name={avatar.seed} size={size} />
      )}
    </View>
  );
}

// Each member's place in a group's circle, as fractions of it: centre x, centre y, diameter.
const TWO = [
  [0.352, 0.352, 0.54],
  [0.648, 0.648, 0.54],
] as const;
const THREE = [
  [0.292, 0.38, 0.5],
  [0.708, 0.38, 0.5],
  [0.5, 0.74, 0.5],
] as const;

/**
 * A group is a muted circle holding its members' own still pictures: three, or two and how many
 * more. Below 36 pt two faces; below 24 pt, or from a host that sends no members, the people
 * symbol, since a cluster that small reads as a smudge.
 */
function KinGroupAvatar(props: { readonly avatar: KinAvatarView; readonly size: number }) {
  const { size } = props;
  const members = props.avatar.members;
  if (members === undefined || members.shown.length === 0 || size < 24)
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
  const roomy = size >= 36 && members.shown.length >= 3;
  const more = members.count - 2;
  const places = roomy ? THREE : TWO;
  const slots = roomy && more > 1 ? [...members.shown.slice(0, 2), null] : members.shown;
  const ring = size / 32;
  return (
    <View className="rounded-full bg-grouped-card" style={{ width: size, height: size }}>
      {places.map(([x, y, d], index) => {
        const member = slots[index];
        if (member === undefined) return null;
        const inner = d * size;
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
                  style={{ fontSize: kinInitialsFontSize(`+${more}`, inner), lineHeight: inner }}
                >
                  {`+${more}`}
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
  if (url !== null)
    return (
      <Image
        source={{ uri: url }}
        style={{ width: size, height: size, borderRadius: size / 2 }}
        contentFit="cover"
        cachePolicy="memory-disk"
      />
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
