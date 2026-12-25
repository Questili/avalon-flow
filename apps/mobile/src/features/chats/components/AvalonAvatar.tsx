import {
  avalonAgentToneForTheme,
  avalonGroupCluster,
  avalonInitials,
  avalonInitialsFontSize,
  avalonInitialsTone,
} from "@t3tools/client-runtime/avalon/avalonFaces";
import { avalonPersonSeed } from "@t3tools/client-runtime/avalon/avalonProfiles";
import type { AvalonAvatarView } from "@t3tools/client-runtime/avalon/avalonScreenState";
import { traits } from "blobatar";
import { Image } from "expo-image";
import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { useAssetUrl } from "../../../state/assets";
import { useAppearancePreferences } from "../../settings/appearance/AppearancePreferencesProvider";
import { useAvalonHostProfiles } from "../state/useAvalonProfiles";
import {
  AvalonAgentFace,
  AvalonFittedBlobatar,
  AvalonStillBlobatar,
  type AvalonFace,
  type AvalonFaceTone,
} from "./AvalonAgentFace";

// `bar` matches the navigation bar's round back button, so a chat's face reads beside it.
const SIZE = { mini: 18, small: 28, bar: 44, regular: 40, large: 48, profile: 88 } as const;

function useAgentTone(): (seed: string) => AvalonFaceTone {
  const dark = useAppearancePreferences().themeAppearance === "dark";
  return (seed) => {
    const tone = avalonAgentToneForTheme(traits(seed)("tone"), dark);
    return tone === undefined ? {} : { tone };
  };
}

/**
 * Who a chat is with. A person is the picture they chose, else their initials; an agent is the
 * blobatar for its stable id, and a group is a few of its members. With `face`, an agent's face
 * shows what it is doing.
 */
export function AvalonAvatar(props: {
  readonly avatar: AvalonAvatarView;
  /** `mini` leads an author line; `bar` sits beside a chat's title; `large` heads a details sheet. */
  readonly size?: keyof typeof SIZE;
  /** An agent's state on an open chat; without it the face is still, as in every list. */
  readonly face?: AvalonFace | undefined;
}) {
  const size = SIZE[props.size ?? "regular"];
  const { avatar } = props;
  const toneOf = useAgentTone();
  if (avatar.kind === "agent") {
    const inner = Math.round(size * AGENT_INSET);
    return (
      <View
        accessible={false}
        importantForAccessibility="no-hide-descendants"
        className="items-center justify-center"
        style={{ width: size, height: size }}
      >
        {props.face !== undefined ? (
          <AvalonAgentFace
            seed={avatar.seed}
            size={inner}
            face={props.face}
            tone={toneOf(avatar.seed)}
          />
        ) : props.size === "bar" || props.size === "large" || props.size === "profile" ? (
          <AvalonFittedBlobatar seed={avatar.seed} size={inner} tone={toneOf(avatar.seed)} />
        ) : (
          <AvalonStillBlobatar seed={avatar.seed} size={inner} tone={toneOf(avatar.seed)} />
        )}
      </View>
    );
  }
  return (
    <View accessible={false} importantForAccessibility="no-hide-descendants">
      {avatar.kind === "person" ? (
        <AvalonPersonAvatar avatar={avatar} size={size} />
      ) : (
        <AvalonGroupAvatar avatar={avatar} size={size} />
      )}
    </View>
  );
}

const AGENT_INSET = 1;

/**
 * A group is a muted circle holding a few of its members' own still pictures (`avalonGroupCluster`),
 * else the people symbol. The circle clips, so a face's ring never spills past it.
 */
function AvalonGroupAvatar(props: { readonly avatar: AvalonAvatarView; readonly size: number }) {
  const { size } = props;
  const toneOf = useAgentTone();
  const cluster = avalonGroupCluster(props.avatar, size);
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
                  style={{
                    fontSize: avalonInitialsFontSize(cluster.more, inner),
                    lineHeight: inner,
                  }}
                >
                  {cluster.more}
                </Text>
              </View>
            ) : member.kind === "person" ? (
              <AvalonPersonAvatar avatar={member} size={inner} />
            ) : (
              <AvalonFittedBlobatar seed={member.seed} size={inner} tone={toneOf(member.seed)} />
            )}
          </View>
        );
      })}
    </View>
  );
}

function AvalonPersonAvatar(props: { readonly avatar: AvalonAvatarView; readonly size: number }) {
  const { size } = props;
  const { environmentId, profiles } = useAvalonHostProfiles();
  const profile = profiles.find((one) => avalonPersonSeed(one.personId) === props.avatar.seed);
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
        testID="avalon-avatar-picture"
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
  const letters = name === undefined ? null : avalonInitials(name);
  return (
    <View
      className="items-center justify-center"
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: avalonInitialsTone(props.avatar.seed),
      }}
    >
      {letters === null ? null : (
        <Text
          allowFontScaling={false}
          numberOfLines={1}
          className="font-t3-bold text-white"
          style={{ fontSize: avalonInitialsFontSize(letters, size), lineHeight: size }}
        >
          {letters}
        </Text>
      )}
    </View>
  );
}
