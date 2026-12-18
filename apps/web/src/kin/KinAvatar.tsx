import { Blobatar } from "@blobatar/react";
import {
  kinGroupCluster,
  kinInitials,
  kinInitialsFontSize,
  kinInitialsTone,
} from "@t3tools/client-runtime/kin/kinFaces";
import type { KinAvatarView } from "@t3tools/client-runtime/kin/kinScreenState";
import { UsersIcon } from "lucide-react";

import { KinAgentFace, KinFittedBlobatar, type KinFace } from "./KinAgentFace";
import { useKinPersonFace } from "./kinPictures";

// `header` is `md` beside a chat's title, matching its icon buttons; a pebble there fills its box.
const PIXELS = { lg: 72, header: 32, md: 32, sm: 24, xs: 16 } as const;

/**
 * Who a chat is with. A person is the picture they chose, else their initials; an agent is the
 * blobatar for its stable id, and a group is a few of its members. With `face`, an agent's face
 * shows what it is doing.
 */
export function KinAvatar(props: {
  readonly avatar: KinAvatarView;
  /** `header` sits beside a chat's title; `xs` leads an author line; `lg` heads a profile. */
  readonly size?: keyof typeof PIXELS;
  /** An agent's state on an open chat; without it the face is still, as in every list. */
  readonly face?: KinFace | undefined;
}) {
  const size = PIXELS[props.size ?? "md"];
  const { avatar } = props;
  if (avatar.kind === "agent") {
    // People and groups are circles; an agent sits in a squircle, so who is software reads at a glance.
    const inner = Math.round(size * AGENT_INSET);
    return (
      <span
        aria-hidden
        data-kin-avatar="agent"
        className="flex shrink-0 items-center justify-center bg-muted ring-1 ring-border ring-inset"
        style={{ width: size, height: size, borderRadius: AGENT_RADIUS }}
      >
        {props.face !== undefined ? (
          <KinAgentFace seed={avatar.seed} size={inner} face={props.face} />
        ) : props.size === "header" ? (
          <KinFittedBlobatar seed={avatar.seed} size={inner} />
        ) : (
          <Blobatar name={avatar.seed} size={inner} alt="" draggable={false} />
        )}
      </span>
    );
  }
  return (
    <span aria-hidden data-kin-avatar={avatar.kind} className="flex shrink-0">
      {avatar.kind === "person" ? (
        <KinPersonAvatar avatar={avatar} size={size} />
      ) : (
        <KinGroupAvatar avatar={avatar} size={size} />
      )}
    </span>
  );
}

// The face inside an agent's squircle, so its body never touches the frame.
const AGENT_INSET = 0.84;
// A squircle's corner, as a share of its side so every size keeps one shape.
const AGENT_RADIUS = "28%";

// Opaque, so each face's ring hides the one it overlaps; near the phone's grouped card in both themes.
const GROUP_FILL = "bg-message";

/**
 * A group is a muted circle holding a few of its members' own still pictures (`kinGroupCluster`),
 * else the people symbol. The circle clips, so a face's ring never spills past it.
 */
function KinGroupAvatar(props: { readonly avatar: KinAvatarView; readonly size: number }) {
  const { size } = props;
  const cluster = kinGroupCluster(props.avatar, size);
  if (cluster === null)
    return (
      <span
        data-kin-group-symbol=""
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
            data-kin-group-face={member?.kind ?? "more"}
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
                  fontSize: kinInitialsFontSize(cluster.more, inner),
                }}
              >
                {cluster.more}
              </span>
            ) : member.kind === "person" ? (
              <KinPersonAvatar avatar={member} size={inner} />
            ) : (
              <KinFittedBlobatar seed={member.seed} size={inner} />
            )}
          </span>
        );
      })}
    </span>
  );
}

function KinPersonAvatar(props: { readonly avatar: KinAvatarView; readonly size: number }) {
  const { size } = props;
  const face = useKinPersonFace(props.avatar.seed);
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
  return <KinInitials seed={props.avatar.seed} name={name} size={size} />;
}

/** Two letters on the person's colour; with no name yet, the colour alone. */
export function KinInitials(props: {
  readonly seed: string;
  readonly name: string | undefined;
  readonly size: number;
}) {
  const { size } = props;
  const letters = props.name === undefined ? null : kinInitials(props.name);
  return (
    <span
      data-kin-initials=""
      className="flex select-none items-center justify-center rounded-full font-semibold text-white leading-none tracking-tight"
      style={{
        width: size,
        height: size,
        fontSize: kinInitialsFontSize(letters ?? "", size),
        backgroundColor: kinInitialsTone(props.seed),
      }}
    >
      {letters}
    </span>
  );
}
