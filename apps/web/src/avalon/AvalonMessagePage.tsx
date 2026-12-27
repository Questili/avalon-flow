import { avalonBodyMarkdown } from "@t3tools/client-runtime/avalon/avalonChatFeed";
import { avalonDocPieceKey, avalonMessagePieces } from "@t3tools/client-runtime/avalon/avalonDocs";
import {
  avalonBriefFold,
  avalonLinkedMarkdown,
  avalonLinkOf,
  avalonLinkTitle,
  avalonPageView,
} from "@t3tools/client-runtime/avalon/avalonMessagePage";
import {
  AvalonChatId,
  AvalonOrgId,
  AvalonPersonId,
  type EnvironmentId,
  type AvalonEmbed,
  type AvalonUiRef,
  type AvalonMessageLink,
} from "@t3tools/contracts";
import { Link, useRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ChevronDownIcon } from "lucide-react";
import { useId, useState, type ReactNode } from "react";

import { type ChatMarkdownContextReference } from "../components/ChatMarkdown";
import { Button } from "../components/ui/button";
import { AvalonMarkdown } from "./AvalonMarkdown";
import { cn } from "../lib/utils";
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

/** A message's markdown with the names in it as links: in a bubble, a page or a brief. */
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

interface PageText extends Where {
  readonly links: ReadonlyArray<AvalonMessageLink> | undefined;
  /** The whole body and its figures, so a block in any part finds the figure drawn for it. */
  readonly body: string;
  readonly embeds: ReadonlyArray<AvalonEmbed> | undefined;
  readonly ui?: readonly AvalonUiRef[] | undefined;
}

/** A stretch of a page: its words with their links, and each figure in its place. */
function AvalonPageText(props: PageText & { readonly markdown: string }) {
  const pieces = avalonMessagePieces(props.markdown, props);
  return pieces.map((piece, index) =>
    piece.type === "text" ? (
      <AvalonLinkedMarkdown
        key={avalonDocPieceKey(piece, index)}
        {...props}
        markdown={piece.text}
      />
    ) : (
      <div key={avalonDocPieceKey(piece, index)} className="py-1">
        <AvalonEmbedView
          environmentId={props.environmentId}
          orgId={AvalonOrgId.make(props.orgId)}
          embed={piece.embed}
        />
      </div>
    ),
  );
}

/** One titled part of a page; its heading folds it away and back. */
function AvalonPageSection(
  props: PageText & { readonly title: string; readonly markdown: string },
) {
  const [open, setOpen] = useState(true);
  const id = useId();
  return (
    <section aria-labelledby={id} className="border-t border-border/70 pt-3">
      <h3 id={id} className="m-0">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="group/avalon-section flex w-full items-center justify-between gap-2 rounded-md text-left text-sm font-semibold text-foreground outline-none ring-ring focus-visible:ring-2 focus-visible:ring-inset"
        >
          {props.title}
          <ChevronDownIcon
            aria-hidden
            className={cn(
              "size-4 shrink-0 text-muted-foreground opacity-0 group-hover/avalon-section:opacity-100 group-focus-visible/avalon-section:opacity-100 pointer-coarse:opacity-100",
              !open && "-rotate-90 opacity-100",
            )}
          />
        </button>
      </h3>
      {open ? (
        <div className="flex flex-col gap-2 pt-1.5">
          <AvalonPageText {...props} />
        </div>
      ) : null}
    </section>
  );
}

/**
 * An agent's long or structured message as a page: full column width, no bubble, its headings as
 * headings, each section folding on its own and its figures in place. A brief is a card
 * (`AvalonBriefCard`); the turn's card, when it has one, closes the page.
 */
export function AvalonMessagePage(
  props: PageText & {
    readonly head: { readonly greeting: string; readonly date: string } | null;
    readonly label: string;
    readonly foot?: ReactNode;
    /** A long brief was folded back: the feed brings its top into view. */
    readonly onCollapse?: (() => void) | undefined;
  },
) {
  const { head, foot, onCollapse, ...text } = props;
  if (head !== null)
    return (
      <AvalonBriefCard
        {...text}
        head={head}
        foot={foot}
        onCollapse={onCollapse}
        label={props.label}
      />
    );
  return (
    <article
      aria-label={props.label}
      className="flex w-full min-w-0 flex-col gap-3 py-1 text-sm text-foreground"
    >
      <AvalonPageBody {...text} brief={false} />
      {foot === undefined || foot === null ? null : <div className="pt-1">{foot}</div>}
    </article>
  );
}

function AvalonPageBody(
  props: PageText & {
    readonly brief: boolean;
    /** The part of the body to lay out, when it shows only its start; the whole body by default. */
    readonly shown?: string;
  },
) {
  const { brief, shown, ...text } = props;
  const source = shown !== undefined && shown.trim() !== "" ? shown : props.body;
  const view = avalonPageView(source, brief);
  const lead =
    view.lead ?? (view.sections.length === 0 && source.trim() !== "" ? source.trim() : null);
  return (
    <>
      {lead === null ? null : <AvalonPageText {...text} markdown={lead} />}
      {view.sections.map((section) => (
        <AvalonPageSection
          key={`${section.title}:${section.markdown.slice(0, 48)}`}
          {...text}
          title={section.title}
          markdown={section.markdown}
        />
      ))}
    </>
  );
}

/**
 * A brief as a calm card: its greeting and date on one line, its first lines, and the rest behind
 * Read brief. Collapsing a long brief hands back to the feed, which brings the card's top into view.
 */
function AvalonBriefCard(
  props: PageText & {
    readonly head: { readonly greeting: string; readonly date: string };
    readonly label: string;
    readonly foot: ReactNode;
    readonly onCollapse: (() => void) | undefined;
  },
) {
  const { head, foot, onCollapse, label, ...text } = props;
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  const fold = avalonBriefFold(props.body);
  const folded = fold.hidden > 0 && !open;
  return (
    <article
      aria-label={label}
      className="flex w-full min-w-0 flex-col gap-3 rounded-2xl border border-border bg-card px-4 py-3 text-sm text-card-foreground"
    >
      <header className="flex min-w-0 items-baseline justify-between gap-3">
        <h2 className="m-0 min-w-0 truncate text-sm font-semibold text-foreground">
          {head.greeting}
        </h2>
        <p className="m-0 shrink-0 text-xs text-muted-foreground tabular-nums">{head.date}</p>
      </header>
      <div id={bodyId} className="flex min-w-0 flex-col gap-3">
        {folded ? (
          <AvalonPageBody {...text} brief shown={fold.preview} />
        ) : (
          <AvalonPageBody {...text} brief />
        )}
      </div>
      {fold.hidden === 0 ? null : (
        <Button
          size="xs"
          variant="outline"
          className="self-start"
          aria-expanded={!folded}
          aria-controls={bodyId}
          onClick={() => {
            setOpen(folded);
            if (!folded) onCollapse?.();
          }}
        >
          {folded ? gt`Read brief` : gt`Collapse`}
        </Button>
      )}
      {foot === undefined || foot === null ? null : <div className="pt-1">{foot}</div>}
    </article>
  );
}
