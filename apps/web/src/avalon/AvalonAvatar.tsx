import { Blobatar } from "@blobatar/react";
import {
  avalonGroupCluster,
  avalonInitials,
  avalonInitialsFontSize,
  avalonInitialsTone,
} from "@t3tools/client-runtime/avalon/avalonFaces";
import type { AvalonAvatarView } from "@t3tools/client-runtime/avalon/avalonScreenState";
import { UsersIcon } from "lucide-react";

import {
  AvalonAgentFace,
  AvalonFittedBlobatar,
  useAgentBlobatarTone,
  type AvalonFace,
} from "./AvalonAgentFace";
import { useAvalonPersonFace } from "./avalonPictures";

// `header` is `md` beside a chat's title, matching its icon buttons; a pebble there fills its box.
const PIXELS = { lg: 72, header: 32, md: 32, sm: 24, xs: 16 } as const;

/**
 * Who a chat is with. A person is the picture they chose, else their initials; an agent is the
 * blobatar for its stable id, and a group is a few of its members. With `face`, an agent's face
 * shows what it is doing.
 */
export function AvalonAvatar(props: {
  readonly avatar: AvalonAvatarView;
  /** `header` sits beside a chat's title; `xs` leads an author line; `lg` heads a profile. */
  readonly size?: keyof typeof PIXELS;
  /** An agent's state on an open chat; without it the face is still, as in every list. */
  readonly face?: AvalonFace | undefined;
}) {
  const size = PIXELS[props.size ?? "md"];
  const { avatar } = props;
  const tone = useAgentBlobatarTone(avatar.seed);
  if (avatar.kind === "agent") {
    const inner = Math.round(size * AGENT_INSET);
    return (
      <span
        aria-hidden
        data-avalon-avatar="agent"
        className="flex shrink-0 items-center justify-center"
        style={{ width: size, height: size }}
      >
        {props.face !== undefined ? (
          <AvalonAgentFace seed={avatar.seed} size={inner} face={props.face} />
        ) : props.size === "header" || props.size === "lg" ? (
          <AvalonFittedBlobatar seed={avatar.seed} size={inner} />
        ) : (
          <Blobatar
            name={avatar.seed}
            size={inner}
            {...(tone === undefined ? {} : { tone })}
            alt=""
            draggable={false}
          />
        )}
      </span>
    );
  }
  return (
    <span aria-hidden data-avalon-avatar={avatar.kind} className="flex shrink-0">
      {avatar.kind === "person" ? (
        <AvalonPersonAvatar avatar={avatar} size={size} />
      ) : (
        <AvalonGroupAvatar avatar={avatar} size={size} />
      )}
    </span>
  );
}

const AGENT_INSET = 1;

// Opaque, so each face's ring hides the one it overlaps; near the phone's grouped card in both themes.
const GROUP_FILL = "bg-message";

/**
 * A group is a muted circle holding a few of its members' own still pictures (`avalonGroupCluster`),
 * else the people symbol. The circle clips, so a face's ring never spills past it.
 */
function AvalonGroupAvatar(props: { readonly avatar: AvalonAvatarView; readonly size: number }) {
  const { size } = props;
  const cluster = avalonGroupCluster(props.avatar, size);
  if (cluster === null)
    return (
      <span
        data-avalon-group-symbol=""
        className={`flex items-center justify-center rounded-full text-muted-foreground ${GROUP_FILL}`}
        style={{ width: size, height: size }}
      >
        <UsersIcon style={{ width: size * 0.55, height: size * 0.55 }} />
      </span>
    );
  const ring = size / 32;
  return (
    <span
      className={`relative block overflow-hidden rounded-full ${GROUP_FILL}`}
      style={{ width: size, height: size }}
    >
      {cluster.slots.map(({ x, y, diameter, member }) => {
        const inner = diameter * size;
        const outer = inner + ring * 2;
        return (
          <span
            key={member?.seed ?? "more"}
            data-avalon-group-face={member?.kind ?? "more"}
            className={`absolute flex items-center justify-center rounded-full ${GROUP_FILL}`}
            style={{
              left: x * size - outer / 2,
              top: y * size - outer / 2,
              width: outer,
              height: outer,
            }}
          >
            {member === null ? (
              <span
                className="flex select-none items-center justify-center rounded-full bg-background font-semibold text-muted-foreground tabular-nums leading-none"
                style={{
                  width: inner,
                  height: inner,
                  fontSize: avalonInitialsFontSize(cluster.more, inner),
                }}
              >
                {cluster.more}
              </span>
            ) : member.kind === "person" ? (
              <AvalonPersonAvatar avatar={member} size={inner} />
            ) : (
              <AvalonFittedBlobatar seed={member.seed} size={inner} />
            )}
          </span>
        );
      })}
    </span>
  );
}

function AvalonPersonAvatar(props: { readonly avatar: AvalonAvatarView; readonly size: number }) {
  const { size } = props;
  const face = useAvalonPersonFace(props.avatar.seed);
  // Until the org's profiles load, a person with no name on the row is their colour alone.
  const name = face?.name ?? props.avatar.name;
  if (face?.picture != null)
    return (
      <img
        src={face.picture}
        alt=""
        width={size}
        height={size}
        draggable={false}
        className="rounded-full object-cover"
        style={{ width: size, height: size }}
      />
    );
  return <AvalonInitials seed={props.avatar.seed} name={name} size={size} />;
}

/** Two letters on the person's colour; with no name yet, the colour alone. */
export function AvalonInitials(props: {
  readonly seed: string;
  readonly name: string | undefined;
  readonly size: number;
}) {
  const { size } = props;
  const letters = props.name === undefined ? null : avalonInitials(props.name);
  return (
    <span
      data-avalon-initials=""
      className="flex select-none items-center justify-center rounded-full font-semibold text-white leading-none tracking-tight"
      style={{
        width: size,
        height: size,
        fontSize: avalonInitialsFontSize(letters ?? "", size),
        backgroundColor: avalonInitialsTone(props.seed),
      }}
    >
      {letters}
    </span>
  );
}
