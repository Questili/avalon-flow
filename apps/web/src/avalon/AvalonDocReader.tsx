import type { AvalonMessageRef } from "@t3tools/contracts/avalonChat";
import type { AvalonDocDetail, AvalonDocSection } from "@t3tools/contracts/avalonDocs";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import {
  AVALON_DOCS,
  avalonDocChangeItem,
  avalonDocChangeLine,
  avalonDocExport,
  avalonDocIsGeneratedFile,
  avalonDocPieceKey,
  avalonDocPieces,
  avalonDocPrevious,
  avalonDocPrivacy,
  avalonDocRef,
  avalonDocSections,
  type AvalonDocAsk,
} from "@t3tools/client-runtime/avalon/avalonDocs";
import {
  EllipsisIcon,
  LinkIcon,
  LockIcon,
  LockOpenIcon,
  MessageCircleQuestionIcon,
  PencilLineIcon,
} from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import { createPortal } from "react-dom";

import { AVALON_FILES } from "@t3tools/client-runtime/avalon/avalonFiles";
import { avalonDocFileId, avalonDocMarkdown } from "@t3tools/client-runtime/avalon/avalonChatFeed";
import { useGT, useMessages } from "gt-react";
import { AvalonMarkdown } from "./AvalonMarkdown";
import { Alert, AlertAction, AlertDescription } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "../components/ui/menu";
import { ACTION_ICONS } from "./avalonActionIcons";
import {
  isSelectionRectVisible,
  observeSelectionActions,
  resolveSelectionToolbarMaxWidth,
  resolveSelectionToolbarPosition,
} from "../lib/selectionActions";
import { downloadPlanAsTextFile } from "../proposedPlan";
import type { AvalonSinceLookedView } from "@t3tools/client-runtime/avalon/avalonSinceLooked";
import { AvalonEmbedView } from "./AvalonEmbedView";
import { AvalonSinceLookedLine } from "./AvalonSinceLookedLine";
import { useAvalonDocOpening } from "./AvalonWiderDialog";
import { avalonDocLabelAction } from "@t3tools/client-runtime/avalon/avalonTemplates";
import { AvalonDocFileCard } from "./AvalonDocFileCard";
import { useNowMinuteMs } from "./useAvalonClock";
import type { AvalonWorkDirectory, AvalonWorkTarget } from "./useAvalonWork";

const HEADINGS = "h1,h2,h3,h4,h5,h6";
const plain = (text: string) =>
  text
    .replace(/[`*_~[\]()<>#]/g, "")
    .replace(/\s+/g, " ")
    .trim();

const normalizeTitle = (text: string) =>
  plain(text)
    .toLowerCase()
    .replace(/[\p{P}\p{S}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

/** Strips a leading markdown H1 when it duplicates `doc.title`, even with whitespace/punctuation or preamble. */
function stripDuplicateLeadingH1(body: string, title: string): string {
  const wanted = normalizeTitle(title);
  if (wanted === "") return body;
  const lines = body.split("\n");
  for (let index = 0; index < lines.length && index < 6; index += 1) {
    const line = lines[index]!;
    const atx = /^\s*#\s+(.+?)\s*#*\s*$/.exec(line);
    if (atx !== null) {
      if (normalizeTitle(atx[1]!) !== wanted) return body;
      let after = index + 1;
      while (after < lines.length && lines[after]!.trim() === "") after += 1;
      return [...lines.slice(0, index), ...lines.slice(after)].join("\n");
    }
    const next = lines[index + 1];
    if (line.trim() !== "" && next !== undefined && /^\s*=+\s*$/.test(next)) {
      if (normalizeTitle(line) !== wanted) return body;
      let after = index + 2;
      while (after < lines.length && lines[after]!.trim() === "") after += 1;
      return [...lines.slice(0, index), ...lines.slice(after)].join("\n");
    }
    if (/^\s*#{2,6}\s+/.test(line)) return body;
  }
  return body;
}

/**
 * The heading element of each section the host names, in order. A heading the host doesn't count
 * (inside a quote, or underlined instead of hashed) is passed over, so a section is never
 * hung on the wrong one.
 */
function findHeadings(
  root: HTMLElement,
  outline: ReadonlyArray<AvalonDocSection>,
): ReadonlyMap<string, HTMLElement> {
  const found = new Map<string, HTMLElement>();
  const drawn = Array.from(root.querySelectorAll<HTMLElement>(HEADINGS)).filter(
    (heading) => heading.closest("blockquote,li,table,[data-avalon-doc-embed]") === null,
  );
  let at = 0;
  for (const section of outline) {
    if (section.id === "top") continue;
    const wanted = plain(section.title);
    const index = drawn.findIndex(
      (heading, i) =>
        i >= at &&
        Number(heading.tagName.slice(1)) === section.level &&
        plain(heading.dataset.avalonDocTitle ?? heading.textContent ?? "") === wanted,
    );
    if (index === -1) continue;
    const heading = drawn[index]!;
    found.set(section.id, heading);
    at = index + 1;
  }
  return found;
}

/** The section a node sits in: the one whose heading is the last at or before it. */
function sectionAt(
  root: HTMLElement,
  headings: ReadonlyMap<string, HTMLElement>,
  node: Node,
  hasTop: boolean,
): string | null {
  let held: string | null = hasTop ? "top" : null;
  for (const [id, heading] of headings) {
    if (!root.contains(heading)) continue;
    const order = heading.compareDocumentPosition(node);
    if (
      heading === node ||
      order & Node.DOCUMENT_POSITION_FOLLOWING ||
      order & Node.DOCUMENT_POSITION_CONTAINED_BY
    )
      held = id;
    else break;
  }
  return held;
}

export type AvalonDocPoint = (ref: AvalonMessageRef, intent: AvalonDocAsk) => void;

const FILE_IMAGE = `#${STORED_ID.file}`;
// The sanitizer drops a source with a scheme it doesn't know; a fragment reaches the renderer,
// which loads nothing else from one.
const fileImageSource = (id: string) => `${FILE_IMAGE}${id}`;
const fileImageAttachment = (src: string) =>
  src.startsWith(FILE_IMAGE) ? avalonDocFileId(src.slice(1)) : null;

/**
 * The doc's one Change button in the page header (`avalonDocChangeItem`): by hand straight to the
 * section, or a pick of sections when there are several; else through an agent where there is one.
 */
function DocChangeButton(props: {
  readonly onAsk: ((intent: AvalonDocAsk) => void) | null;
  /** Null where this reader may not change it by hand. */
  readonly sections: ReadonlyArray<{ readonly id: string; readonly title: string }> | null;
  readonly onEdit: ((section: string) => void) | null;
  readonly suggests: boolean;
}) {
  const { onAsk, sections, onEdit } = props;
  const byHand = onEdit !== null && sections !== null && sections.length > 0;
  const change = avalonDocChangeItem({ byHand, ownerLevel: !props.suggests });
  if (change.by === "agent") {
    return onAsk === null ? null : (
      <Button size="sm" variant="ghost" onClick={() => onAsk("change")}>
        <PencilLineIcon />
        {change.label}
      </Button>
    );
  }
  if (onEdit === null || sections === null) return null;
  const only = sections.length === 1 ? sections[0] : undefined;
  if (only !== undefined) {
    return (
      <Button size="sm" variant="ghost" onClick={() => onEdit(only.id)}>
        <PencilLineIcon />
        {change.label}
      </Button>
    );
  }
  return (
    <Menu>
      <MenuTrigger render={<Button size="sm" variant="ghost" />}>
        <PencilLineIcon />
        {change.label}
      </MenuTrigger>
      <MenuPopup align="end">
        {sections.map((section) => (
          <MenuItem key={section.id} onClick={() => onEdit(section.id)}>
            {section.title}
          </MenuItem>
        ))}
      </MenuPopup>
    </Menu>
  );
}

/** A doc as a document: its title, who last changed it and how, then everything the agent wrote. */
export function AvalonDocReader(
  props: AvalonWorkTarget & {
    readonly doc: AvalonDocDetail;
    readonly directory: AvalonWorkDirectory;
    /** The section to arrive at. */
    readonly section: string | null;
    /** Null where no agent keeps the doc, so there is nobody to ask. */
    readonly onPoint: AvalonDocPoint | null;
    /** A teammate's Change this is a suggestion the owner decides on. */
    readonly suggests?: boolean;
    readonly onCopyLink: (section: string | null) => void;
    /** Copies this markdown as clean text (`avalonDocCopyText`). */
    readonly onCopyText: (markdown: string) => void;
    /** Opens a section to change by hand; null where this reader may not. */
    readonly onEdit: ((section: string) => void) | null;
    readonly onSeeChanges: ((to: number) => void) | null;
    readonly sinceLooked?: AvalonSinceLookedView | null;
    readonly onOpenSinceLooked?: () => void;
    readonly onOpenLatest: () => void;
    readonly onHistory: () => void;
    /** Null where the doc is a file already, or this browser may not make one. */
    readonly onExportPdf: (() => void) | null;
    /** Null where this browser may not restore. */
    readonly onRestore: ((version: number) => void) | null;
    /** A copy as its own file in Files; null where this reader may not make one. */
    readonly onCopy: (() => void) | null;
    /** Null where this reader may not delete it, or it is deleted already. */
    readonly onDelete: (() => void) | null;
    /** Where the page header's own buttons go. */
    readonly actions: HTMLElement | null;
    /** What links to the doc and what it links to, after the body. */
    readonly linked: React.ReactNode;
  },
) {
  const { doc, onPoint } = props;
  const { names } = props.directory;
  const now = new Date(useNowMinuteMs());
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const [article, setArticle] = useState<HTMLDivElement | null>(null);
  const [headings, setHeadings] = useState<ReadonlyMap<string, HTMLElement>>(new Map());
  const sections = avalonDocSections(doc.body, doc.outline);
  const { onEdit } = props;
  const editSection = (id: string | null) => {
    const found = id === null ? undefined : sections?.find((section) => section.id === id);
    return onEdit === null || found === undefined ? null : () => onEdit(found.id);
  };
  const hasTop = doc.outline[0]?.id === "top";
  const line = avalonDocChangeLine(
    {
      at: doc.version.at,
      kind: doc.version.kind,
      summary: doc.version.summary,
      by: doc.version.provenance.by,
    },
    names,
    now,
  );
  const m = useMessages();
  const gt = useGT();
  const isGeneratedFile = avalonDocIsGeneratedFile(doc);
  const old = doc.version.version !== doc.latest.version;
  const previous = avalonDocPrevious(doc.version);
  const privacy = doc.readers === undefined ? avalonDocPrivacy(doc) : null;
  const opening = useAvalonDocOpening(props, doc);
  const label = opening.canLabel ? avalonDocLabelAction(doc) : null;
  const displayBody = stripDuplicateLeadingH1(doc.body, doc.title);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- finds the heading elements the markdown renderer drew, to jump to them and resolve text selections, again whenever it redraws
  useLayoutEffect(() => {
    const root = article;
    if (root === null) return;
    const scan = () => {
      const next = findHeadings(root, doc.outline);
      setHeadings((held) => {
        const same = next.size === held.size && [...next].every(([id, el]) => held.get(id) === el);
        return same ? held : next;
      });
    };
    scan();
    const observer = new MutationObserver(scan);
    observer.observe(root, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
    };
  }, [article, doc.outline]);

  // Moves the reader's own scroller only: `scrollIntoView` also shifts the page around it.
  const reveal = (element: HTMLElement | undefined) => {
    if (scroller === null || element === undefined) return;
    const top = element.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    scroller.scrollTo({ top: scroller.scrollTop + top - 12 });
  };
  /** A link to another part of the doc, such as a footnote, goes there in this scroller. */
  const followFragment = (event: MouseEvent<HTMLElement>) => {
    const link = event.target instanceof Element ? event.target.closest("a") : null;
    const href = link?.getAttribute("href");
    if (article === null || href === null || href === undefined || !href.startsWith("#")) return;
    event.preventDefault();
    event.stopPropagation();
    let id = href.slice(1);
    try {
      id = decodeURIComponent(id);
    } catch {
      // A malformed escape is looked up as written.
    }
    const bare = (held: string) => held.replace(/^(user-content-)+/, "");
    reveal(
      [...article.querySelectorAll<HTMLElement>("[id]")].find(
        (held) => held.id === id || bare(held.id) === bare(id),
      ),
    );
  };
  const arrived = useRef<string | null>(null);
  const target = props.section !== null && headings.has(props.section) ? props.section : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the page to the section a link or a search hit named, once its heading is drawn
  useEffect(() => {
    if (target === null || arrived.current === target) return;
    const heading = headings.get(target);
    if (heading === undefined || scroller === null) return;
    arrived.current = target;
    const top = heading.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    scroller.scrollTo({ top: scroller.scrollTop + top - 12 });
  }, [target, headings, scroller]);

  const point = (section: string | null) =>
    onPoint === null ? null : (intent: AvalonDocAsk) => onPoint(avalonDocRef(doc, section), intent);
  const exportMarkdown = () => {
    const file = avalonDocExport(doc);
    downloadPlanAsTextFile(file.filename, file.text);
  };

  return (
    <>
      {props.actions === null
        ? null
        : createPortal(
            <>
              <DocChangeButton
                onAsk={point(null)}
                sections={onEdit === null ? null : sections}
                onEdit={onEdit}
                suggests={props.suggests === true}
              />
              <Menu>
                <MenuTrigger
                  render={<Button size="icon-sm" variant="ghost" aria-label="Doc actions" />}
                >
                  <EllipsisIcon />
                </MenuTrigger>
                <MenuPopup align="end">
                  {point(null) === null ? null : (
                    <MenuItem onClick={() => point(null)?.("ask")}>
                      <ACTION_ICONS.askAgent />
                      {AVALON_DOCS.ask}
                    </MenuItem>
                  )}
                  <MenuItem onClick={() => props.onCopyLink(null)}>
                    <ACTION_ICONS.link />
                    {AVALON_DOCS.copyLink}
                  </MenuItem>
                  {doc.body.trim() === "" ? null : (
                    <MenuItem onClick={() => props.onCopyText(doc.body)}>
                      <ACTION_ICONS.copy />
                      {AVALON_DOCS.copyText}
                    </MenuItem>
                  )}
                  {props.onCopy === null ? null : (
                    <MenuItem onClick={props.onCopy}>
                      <ACTION_ICONS.copy />
                      {m(AVALON_FILES.copy)}
                    </MenuItem>
                  )}
                  <MenuItem onClick={props.onHistory}>
                    <ACTION_ICONS.history />
                    {AVALON_DOCS.history}
                  </MenuItem>
                  {label === null ? null : (
                    <MenuItem onClick={() => opening.change({ sensitive: label.sensitive })}>
                      {label.sensitive ? <LockIcon /> : <LockOpenIcon />}
                      {label.label}
                    </MenuItem>
                  )}
                  {isGeneratedFile ? null : props.onExportPdf === null ? (
                    <MenuItem onClick={exportMarkdown}>
                      <ACTION_ICONS.export />
                      {AVALON_DOCS.export}
                    </MenuItem>
                  ) : (
                    <MenuSub>
                      <MenuSubTrigger>
                        <ACTION_ICONS.export />
                        {gt({ context: "menu, saves a copy of the doc as a file" })`Export`}
                      </MenuSubTrigger>
                      <MenuSubPopup>
                        <MenuItem onClick={exportMarkdown}>{AVALON_DOCS.export}</MenuItem>
                        <MenuItem onClick={props.onExportPdf}>{AVALON_DOCS.exportPdf}</MenuItem>
                      </MenuSubPopup>
                    </MenuSub>
                  )}
                  {props.onDelete === null ? null : (
                    <>
                      <MenuSeparator />
                      <MenuItem variant="destructive" onClick={props.onDelete}>
                        <ACTION_ICONS.remove />
                        {m(AVALON_FILES.toTrash)}
                      </MenuItem>
                    </>
                  )}
                </MenuPopup>
              </Menu>
            </>,
            props.actions,
          )}
      <div
        ref={setScroller}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain scrollbar-gutter-both"
      >
        <article className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-6 pt-6 pb-24">
          <header className="flex flex-col gap-2">
            <h1 className="text-2xl font-semibold tracking-tight text-foreground">{doc.title}</h1>
            <p className="text-sm text-muted-foreground">
              {line.lead}
              {line.summary === null ? null : ` · ${line.summary}`}
              {previous === null || isGeneratedFile || props.onSeeChanges === null ? null : (
                <>
                  {" · "}
                  <button
                    type="button"
                    onClick={() => props.onSeeChanges?.(doc.version.version)}
                    className="rounded-sm font-medium text-foreground underline-offset-2 outline-none ring-ring hover:underline focus-visible:ring-2 focus-visible:ring-inset"
                  >
                    {AVALON_DOCS.changes}
                  </button>
                </>
              )}
            </p>
            {doc.version.afterReading === undefined ? null : (
              <p className="text-xs text-muted-foreground">
                {m(AVALON_FILES.savedAfterReading(doc.version.afterReading))}
              </p>
            )}
            {old ? null : (
              <AvalonSinceLookedLine
                view={props.sinceLooked ?? null}
                onOpen={() => props.onOpenSinceLooked?.()}
              />
            )}
            {opening.dialog}
            {opening.problem === null ? null : (
              <Alert variant="error">
                <AlertDescription>{opening.problem}</AlertDescription>
                <AlertAction>
                  <Button size="xs" variant="ghost" onClick={opening.dismiss}>
                    Dismiss
                  </Button>
                </AlertAction>
              </Alert>
            )}
            {privacy === null ? null : (
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <LockIcon aria-hidden className="size-3 shrink-0" />
                {privacy}
              </p>
            )}
            {old ? (
              <Alert variant="warning">
                <AlertDescription>
                  {AVALON_DOCS.oldVersion(doc.version.version, doc.latest.version)}
                </AlertDescription>
                <AlertAction>
                  <Button size="xs" variant="outline" onClick={props.onOpenLatest}>
                    {AVALON_DOCS.openLatest}
                  </Button>
                  {props.onRestore === null || isGeneratedFile ? null : (
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => props.onRestore?.(doc.version.version)}
                    >
                      {AVALON_DOCS.restore}
                    </Button>
                  )}
                </AlertAction>
              </Alert>
            ) : null}
          </header>
          {doc.version.file === undefined ? null : (
            <AvalonDocFileCard environmentId={props.environmentId} file={doc.version.file} />
          )}
          {displayBody.trim() === "" ? (
            doc.version.file === undefined ? (
              <p className="text-sm text-muted-foreground">{AVALON_DOCS.noText}</p>
            ) : null
          ) : (
            <div
              ref={setArticle}
              onClickCapture={followFragment}
              className="flex flex-col gap-3 leading-relaxed text-foreground"
            >
              {avalonDocPieces(displayBody, doc).map((piece, index) =>
                piece.type === "text" ? (
                  <AvalonMarkdown
                    key={avalonDocPieceKey(piece, index)}
                    text={avalonDocMarkdown(piece.text, fileImageSource)}
                    cwd={undefined}
                    environmentId={props.environmentId}
                    imageAttachment={fileImageAttachment}
                  />
                ) : (
                  <div key={avalonDocPieceKey(piece, index)} data-avalon-doc-embed="">
                    <AvalonEmbedView
                      environmentId={props.environmentId}
                      orgId={props.orgId}
                      embed={piece.embed}
                    />
                  </div>
                ),
              )}
            </div>
          )}
          {props.linked}
        </article>
      </div>
      <AvalonDocSelectionMenu
        root={article}
        scroller={scroller}
        resolve={(node) => (article === null ? null : sectionAt(article, headings, node, hasTop))}
        onAsk={onPoint === null ? null : (section, intent) => point(section)?.(intent)}
        onEdit={(section) => editSection(section)?.()}
        canEdit={onEdit !== null && sections !== null}
        suggests={props.suggests === true}
        onCopyLink={props.onCopyLink}
      />
    </>
  );
}

/** Ask, change and copy link, beside whatever text is selected in the doc. */
function AvalonDocSelectionMenu(props: {
  readonly root: HTMLDivElement | null;
  readonly scroller: HTMLDivElement | null;
  readonly resolve: (node: Node) => string | null;
  readonly onAsk: ((section: string | null, intent: AvalonDocAsk) => void) | null;
  /** Changes the selection's section by hand, where `canEdit`. */
  readonly onEdit: (section: string | null) => void;
  readonly canEdit: boolean;
  readonly suggests: boolean;
  readonly onCopyLink: (section: string | null) => void;
}) {
  const [held, setHeld] = useState<{
    readonly node: Node;
    readonly selection: DOMRect;
  } | null>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const { root, scroller } = props;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to the document's selectionchange to follow text selected inside the doc
  useEffect(() => {
    if (root === null || scroller === null) return;
    const clear = () => setHeld(null);
    const actions = observeSelectionActions({
      element: scroller,
      restoreAfterScroll: true,
      getActionElement: () => barRef.current,
      onDismiss: clear,
      onSelection: () => {
        const selection = window.getSelection();
        const range =
          selection === null || selection.rangeCount === 0 || selection.isCollapsed
            ? null
            : selection.getRangeAt(0);
        if (
          range === null ||
          !root.contains(range.commonAncestorContainer) ||
          range.toString().trim() === ""
        )
          return clear();
        const bounds = scroller.getBoundingClientRect();
        const rect = range.getBoundingClientRect();
        if (
          !isSelectionRectVisible(rect, [
            bounds,
            { left: 0, top: 0, right: innerWidth, bottom: innerHeight },
          ])
        )
          return clear();
        setHeld({ node: range.startContainer, selection: rect });
      },
    });
    document.addEventListener("selectionchange", actions.selectionChanged);
    return () => {
      document.removeEventListener("selectionchange", actions.selectionChanged);
      actions.dispose();
    };
  }, [root, scroller]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the bar's DOM node and clamps it inside the window before paint
  useLayoutEffect(() => {
    const bar = barRef.current;
    if (!bar || !held || !scroller) return;
    const bounds = scroller.getBoundingClientRect();
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    bar.style.left = "0px";
    bar.style.maxWidth = `${resolveSelectionToolbarMaxWidth({ bounds, viewport })}px`;
    const { x, y } = resolveSelectionToolbarPosition({
      bounds,
      viewport,
      selection: held.selection,
      anchorLeft: held.selection.left,
      size: { width: bar.offsetWidth, height: bar.offsetHeight },
    });
    bar.style.left = `${x}px`;
    bar.style.top = `${y}px`;
  }, [held, scroller]);

  if (held === null) return null;
  const done = () => {
    window.getSelection()?.removeAllRanges();
    setHeld(null);
  };
  const { onAsk } = props;
  const change = avalonDocChangeItem({ byHand: props.canEdit, ownerLevel: !props.suggests });
  const section = () => props.resolve(held.node);
  return createPortal(
    <div
      ref={barRef}
      role="toolbar"
      aria-label="About the selected text"
      className="fixed z-50 flex flex-wrap items-center gap-1 rounded-lg border border-border bg-popover p-1 shadow-lg"
      onPointerDown={(event) => event.preventDefault()}
    >
      {onAsk === null ? null : (
        <>
          <Button
            size="xs"
            variant="ghost"
            onClick={() => {
              onAsk(section(), "ask");
              done();
            }}
          >
            <MessageCircleQuestionIcon />
            {AVALON_DOCS.ask}
          </Button>
          {change.by === "agent" ? (
            <Button
              size="xs"
              variant="ghost"
              onClick={() => {
                onAsk(section(), "change");
                done();
              }}
            >
              <PencilLineIcon />
              {change.label}
            </Button>
          ) : null}
        </>
      )}
      {change.by === "hand" ? (
        <Button
          size="xs"
          variant="ghost"
          onClick={() => {
            props.onEdit(section());
            done();
          }}
        >
          <PencilLineIcon />
          {change.label}
        </Button>
      ) : null}
      <Button
        size="xs"
        variant="ghost"
        onClick={() => {
          props.onCopyLink(section());
          done();
        }}
      >
        <LinkIcon />
        {AVALON_DOCS.copyLink}
      </Button>
    </div>,
    document.body,
  );
}
