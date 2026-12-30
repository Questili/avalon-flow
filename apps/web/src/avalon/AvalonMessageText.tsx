import { avalonBodyMarkdown } from "@t3tools/client-runtime/avalon/avalonChatFeed";
import {
  avalonDocPieceKey,
  type AvalonMessagePiece,
} from "@t3tools/client-runtime/avalon/avalonDocs";
import {
  avalonLinkedMarkdown,
  avalonLinkOf,
  avalonLinkTitle,
} from "@t3tools/client-runtime/avalon/avalonMessageText";
import {
  AvalonChatId,
  AvalonOrgId,
  AvalonPersonId,
  type AvalonMessageLink,
} from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { Link, useRouter } from "@tanstack/react-router";
import { Fragment, type ReactNode } from "react";

import { type ChatMarkdownContextReference } from "../components/ChatMarkdown";
import { AvalonMarkdown } from "./AvalonMarkdown";
import { AvalonEmbedView } from "./AvalonEmbedView";
import { openAvalonProfile } from "./avalonProfileState";
import { avalonChatFilePlace, avalonChatRecordPlace } from "./avalonPlaces";
import { useAvalonChatOpen } from "./AvalonSidePanel";
import { openAvalonSettings } from "./avalonSettingsAddress";
import { avalonProfileRequestAtom } from "./avalonTeamForm";
import { appAtomRegistry } from "../rpc/atomRegistry";

interface Where {
  readonly environmentId: EnvironmentId;
  readonly orgId: string;
}

/** A name in a message, as an in-app link to what it names; its hover says the entry's state. */
export function AvalonInAppLink(
  props: Where & {
    readonly link: AvalonMessageLink;
    readonly label: string;
    readonly className?: string;
  },
) {
  const { link, label } = props;
  const params = { environmentId: props.environmentId, orgId: props.orgId };
  const title = avalonLinkTitle(link);
  const to = link.to;
  const router = useRouter();
  const open = useAvalonChatOpen(props);
  switch (to._tag) {
    case "chat":
      return (
        <Link
          to="/avalon/$environmentId/$orgId/$chatId"
          params={{ ...params, chatId: to.chatId }}
          title={title}
          onClick={() => {
            // An agent's bare name opens its page beside its chat; "finance chat" just the chat.
            if (!/\bchat$/i.test(label.trim()))
              appAtomRegistry.set(avalonProfileRequestAtom, AvalonChatId.make(to.chatId));
          }}
        >
          {label}
        </Link>
      );
    case "settings":
      return (
        <button
          type="button"
          className="text-info-foreground hover:underline focus-visible:underline outline-none"
          onClick={() => openAvalonSettings(router.history)}
        >
          {label}
        </button>
      );
    case "person":
      return (
        <button
          type="button"
          className="text-info-foreground hover:underline focus-visible:underline outline-none"
          onClick={() =>
            openAvalonProfile({
              environmentId: props.environmentId,
              orgId: AvalonOrgId.make(props.orgId),
              personId: AvalonPersonId.make(to.personId),
            })
          }
        >
          {label}
        </button>
      );
    case "file":
      return (
        <Link
          {...avalonChatFilePlace(to)}
          params={params}
          title={title}
          className={props.className}
        >
          {label}
        </Link>
      );
    case "record": {
      const place = avalonChatRecordPlace(to);
      return (
        <Link
          to={place.to}
          params={{ ...params, ...place.params }}
          search={place.search}
          title={title}
          className={props.className}
          onClick={(event) => open(to, label, event)}
        >
          {label}
        </Link>
      );
    }
  }
}

/** A message's markdown with the names in it as links: the words in its bubble. */
export function AvalonLinkedMarkdown(
  props: Where & {
    readonly markdown: string;
    readonly links: ReadonlyArray<AvalonMessageLink> | undefined;
  },
) {
  const renderContextReference = (reference: ChatMarkdownContextReference): ReactNode => {
    const link = avalonLinkOf(
      `t3-context://v1/${reference.kind}/${reference.contextId}`,
      props.links,
    );
    return link === null ? (
      <span>{reference.label}</span>
    ) : (
      <AvalonInAppLink {...props} link={link} label={reference.label} />
    );
  };
  return (
    <AvalonMarkdown
      text={avalonLinkedMarkdown(avalonBodyMarkdown(props.markdown), props.links)}
      cwd={undefined}
      environmentId={props.environmentId}
      lineBreaks
      renderContextReference={renderContextReference}
    />
  );
}

/** An agent's message in its order: `words` draws each stretch of text, and a figure stands between. */
export function AvalonMessagePieces(
  props: Where & {
    readonly pieces: ReadonlyArray<AvalonMessagePiece>;
    readonly words: (markdown: string) => ReactNode;
  },
) {
  return props.pieces.map((piece, index) => (
    <Fragment key={avalonDocPieceKey(piece, index)}>
      {piece.type === "text" ? (
        props.words(piece.text)
      ) : (
        <div className="w-full min-w-0 py-1">
          <AvalonEmbedView
            environmentId={props.environmentId}
            orgId={AvalonOrgId.make(props.orgId)}
            embed={piece.embed}
          />
        </div>
      )}
    </Fragment>
  ));
}
