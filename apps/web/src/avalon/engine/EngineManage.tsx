import {
  AVALON_ENGINE_CHANGE_COPY as COPY,
  avalonSpaceOrigin,
} from "@t3tools/client-runtime/avalon/engine/changeCopy";
import {
  avalonManageAutomations,
  avalonManageHeld,
  avalonManagePeople,
  avalonManageVersion,
} from "@t3tools/client-runtime/avalon/engine/manageCounts";
import { AVALON_ENGINE_MANAGE_COPY } from "@t3tools/client-runtime/avalon/engine/manageCopy";
import { AVALON_ENGINE_SYNC_COPY } from "@t3tools/client-runtime/avalon/engine/syncCopy";
import { AVALON_ENGINE_PAGE_COPY } from "@t3tools/client-runtime/avalon/engine/pageCopy";
import { useAtomValue } from "@effect/atom-react";
import { useGT, useMessages } from "gt-react";
import {
  ChevronLeftIcon,
  EllipsisIcon,
  MailIcon,
  PlugIcon,
  SlidersHorizontalIcon,
  UsersRoundIcon,
  ZapIcon,
} from "lucide-react";
import { useRef, useState } from "react";

import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import {
  Menu,
  MenuCheckboxItem,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "../../components/ui/menu";
import {
  Sheet,
  SheetDescription,
  SheetHeader,
  SheetPopup,
  SheetTitle,
} from "../../components/ui/sheet";
import { Toggle, ToggleGroup } from "../../components/ui/toggle-group";
import { ACTION_ICONS } from "../avalonActionIcons";
import { useAvalonFormDiscard, useAvalonLeaveGuard } from "../AvalonFormDiscard";
import { useAvalonOwnerLevel } from "../useAvalonOwnerLevel";
import { EngineAdjust } from "./EngineAdjust";
import type { EngineManagePartProps, EngineTotalsChoice } from "./engineHost";
import {
  useAvalonEngineAutomations,
  useAvalonEngineFeeds,
  useAvalonEnginePeople,
  useAvalonEngineVersions,
} from "./avalonEngineGovernHooks";
import { avalonEngineShownAtom } from "./avalonEngineHooks";
import { EngineManageAutomations } from "./EngineManageAutomations";
import { intoView, ManageInside } from "./engineManageParts";
import { EngineManageApp } from "./EngineManageApp";
import { EngineManageMail } from "./EngineManageMail";
import { EngineManagePeople } from "./EngineManagePeople";
import { EngineManageStatus } from "./EngineManageStatus";
import { EngineManageVersions } from "./EngineManageVersions";
import { EnginePlaceItems } from "./EnginePlace";
import { useOpenEngineChange } from "./engineSettingsDraft";
import {
  EngineTransferItems,
  EngineTransferSheets,
  engineImports,
  type EngineTransferSheet,
} from "./EngineTransferMenu";

const PARTS = ["people", "settings", "automations", "app", "mail", "versions", "status"] as const;
type Part = (typeof PARTS)[number];

/** A Space's own menu. Whoever runs the company also manages the Space from it. */
export function EngineManageMenu(
  props: EngineManagePartProps & {
    /** No list on the page has a menu of its own to take records out from. */
    readonly exports: boolean;
    readonly totals?: EngineTotalsChoice | undefined;
  },
) {
  const gt = useGT();
  const m = useMessages();
  const { totals } = props;
  const { space } = props;
  /** The Space inside this one that the sheet moved on to. */
  const [inner, setInner] = useState<string | null>(null);
  const shown = useAtomValue(avalonEngineShownAtom(props.target)).spaces;
  const inside = shown.filter((one) => one.inside?.space === space.space);
  /** A Space that only gathers others keeps no records, so mail and apps fill one of those. */
  const gathers = shown.find((one) => one.space === space.space)?.kinds.length === 0;
  const managed = inside.find((one) => one.space === inner) ?? space;

  const owner = useAvalonOwnerLevel(props.target.environmentId);
  const [moving, setMoving] = useState<EngineTransferSheet | null>(null);
  const openChange = useOpenEngineChange(props.target);
  const [part, setPart] = useState<Part>("people");
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState(false);
  const pending = useRef<(() => void) | null>(null);
  const discard = useAvalonFormDiscard(typed, () => {
    setTyped(false);
    const go = pending.current;
    pending.current = null;
    go?.();
  });
  const guard = useAvalonLeaveGuard(open && typed, () => setTyped(false));
  const leave = (go: () => void) => {
    if (!typed) return go();
    pending.current = go;
    discard.close();
  };
  const managing = {
    ...props,
    space: managed,
    onLeaveManage: () => {
      setTyped(false);
      setOpen(false);
    },
  };
  const reviews = owner ? (props.reviews ?? []) : [];
  const trigger = useRef<HTMLButtonElement>(null);
  const show = (next: Part) => {
    setInner(null);
    setPart(next);
    setOpen(true);
  };
  const names: Record<Part, string> = {
    people: gt({ context: "tab, who can open a Space" })`People`,
    settings: gt({ context: "tab, edit a Space's words, stages, choices and fields" })`Settings`,
    automations: gt({ context: "tab, what a Space does by itself" })`Automations`,
    app: m(AVALON_ENGINE_SYNC_COPY.tabShort),
    mail: gt({ context: "tab, mail that becomes records of a Space" })`From mail`,
    versions: gt({ context: "tab, a Space's published versions" })`Versions`,
    status: gt({ context: "tab, whether a Space is on, paused or archived" })`Status`,
  };
  const imports = engineImports(space);
  if (!owner && !imports && !props.exports && totals === undefined) return null;
  return (
    <>
      <Menu>
        <MenuTrigger
          render={
            <Button
              ref={trigger}
              size="icon-sm"
              variant="ghost-muted"
              aria-label={owner ? gt`Manage ${space.name}` : gt`More for ${space.name}`}
              data-engine-manage
            >
              <span className="relative">
                <EllipsisIcon className="size-4" />
                {reviews.some((one) => one.update) ? (
                  <span
                    aria-hidden
                    className="absolute -end-1 -top-1 size-1.5 rounded-full bg-primary"
                  />
                ) : null}
              </span>
            </Button>
          }
        />
        <MenuPopup align="end">
          {totals === undefined ? null : (
            <MenuCheckboxItem
              closeOnClick
              indicatorPlacement="end"
              checked={totals.all}
              onCheckedChange={totals.show}
            >
              <span className="flex items-center gap-2">
                <ACTION_ICONS.totals className="-mx-0.5 text-muted-foreground opacity-80" />
                {m(AVALON_ENGINE_PAGE_COPY.allTotals)}
              </span>
            </MenuCheckboxItem>
          )}
          {totals !== undefined && (owner || imports || props.exports) ? <MenuSeparator /> : null}
          {owner ? (
            <>
              {reviews.map((one) => (
                <MenuItem
                  key={one.update ? "update" : "draft"}
                  onClick={() => openChange(one.space, one.made)}
                >
                  <ACTION_ICONS.edit />
                  {m(one.update ? COPY.reviewUpdate : COPY.reviewDraft)}
                </MenuItem>
              ))}
              <MenuItem onClick={() => show("people")}>
                <UsersRoundIcon />
                {names.people}
              </MenuItem>
              <MenuItem onClick={() => show("settings")}>
                <SlidersHorizontalIcon />
                {names.settings}
              </MenuItem>
              <MenuItem onClick={() => show("automations")}>
                <ZapIcon />
                {names.automations}
              </MenuItem>
              <MenuItem onClick={() => show("app")}>
                <PlugIcon />
                {m(AVALON_ENGINE_SYNC_COPY.tab)}
              </MenuItem>
              <MenuItem onClick={() => show("mail")}>
                <MailIcon />
                {names.mail}
              </MenuItem>
              <MenuItem onClick={() => show("versions")}>
                <ACTION_ICONS.history />
                {names.versions}
              </MenuItem>
              <MenuItem onClick={() => show("status")}>
                <ACTION_ICONS.pause />
                {names.status}
              </MenuItem>
              <EnginePlaceItems target={props.target} space={space.space} />
              {imports || props.exports ? <MenuSeparator /> : null}
            </>
          ) : null}
          <EngineTransferItems {...props} imports={imports} onOpen={setMoving} />
        </MenuPopup>
      </Menu>
      <EngineTransferSheets
        {...props}
        open={moving}
        onClose={() => setMoving(null)}
        trigger={trigger}
      />
      {owner ? (
        <Sheet
          open={open}
          onOpenChange={(next) => (next ? setOpen(true) : leave(() => setOpen(false)))}
        >
          <SheetPopup side="right" finalFocus={trigger} className="max-w-xl">
            <SheetHeader>
              <SheetTitle className="me-8 wrap-anywhere">{gt`Manage ${managed.name}`}</SheetTitle>
              <SheetDescription>
                {[
                  avalonSpaceOrigin(m, managed.readyMade),
                  m(AVALON_ENGINE_MANAGE_COPY.onlyOwnersOpenThis),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </SheetDescription>
              {managed === space ? null : (
                <Button
                  size="sm"
                  variant="ghost-muted"
                  className="self-start"
                  onClick={() => leave(() => setInner(null))}
                >
                  <ChevronLeftIcon className="rtl:-scale-x-100" />
                  {space.name}
                </Button>
              )}
              <div className="-mx-6 mt-2 overflow-x-auto px-6 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                <ToggleGroup
                  variant="segmented"
                  size="sm"
                  aria-label={gt`What to manage`}
                  value={[part]}
                  onValueChange={(values) => {
                    const next = PARTS.find((one) => one === values[0]);
                    if (next !== undefined && next !== part) leave(() => setPart(next));
                  }}
                >
                  {PARTS.map((one) => (
                    <Toggle key={one} ref={one === part ? intoView : undefined} value={one}>
                      {names[one]}
                      {open ? (
                        <TabCount part={one} target={props.target} space={managed.space} />
                      ) : null}
                    </Toggle>
                  ))}
                </ToggleGroup>
              </div>
            </SheetHeader>
            <div
              className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-6 pb-8"
              key={managed.space}
              data-engine-manage-part={part}
            >
              {part === "people" ? (
                <EngineManagePeople
                  {...managing}
                  inside={managed === space ? inside : []}
                  onInside={(next) => leave(() => setInner(next))}
                />
              ) : part === "settings" ? (
                <EngineAdjust
                  {...managing}
                  onTyped={setTyped}
                  onReview={(made) => {
                    setTyped(false);
                    setOpen(false);
                    openChange(managed.space, made);
                  }}
                />
              ) : part === "automations" ? (
                <EngineManageAutomations {...managing} />
              ) : part === "app" || part === "mail" ? (
                <>
                  {managed === space && gathers ? null : part === "app" ? (
                    <EngineManageApp {...managing} onTyped={setTyped} />
                  ) : (
                    <EngineManageMail {...managing} onTyped={setTyped} />
                  )}
                  <ManageInside
                    inside={managed === space ? inside : []}
                    onInside={(next) => leave(() => setInner(next))}
                  />
                </>
              ) : part === "versions" ? (
                <EngineManageVersions {...managing} pageSpace={space.space} />
              ) : (
                <EngineManageStatus {...managing} />
              )}
            </div>
          </SheetPopup>
        </Sheet>
      ) : null}
      {discard.ask}
      {guard}
    </>
  );
}

/** Where a part stands, on its own tab. One that couldn't be read says nothing here. */
function TabCount(props: {
  readonly part: Part;
  readonly target: EngineManagePartProps["target"];
  readonly space: string;
}) {
  switch (props.part) {
    case "people":
      return <PeopleCount {...props} />;
    case "automations":
      return <AutomationsCount {...props} />;
    case "mail":
      return <MailCount {...props} />;
    case "versions":
      return <VersionCount {...props} />;
    default:
      return null;
  }
}

type CountProps = Pick<React.ComponentProps<typeof TabCount>, "target" | "space">;

function PeopleCount({ target, space }: CountProps) {
  const { people } = useAvalonEnginePeople(target, space);
  if (people._tag !== "ready") return null;
  const who = avalonManagePeople(people.value);
  return who.everyone ? null : <TabBadge count={who.people.length} />;
}

function AutomationsCount({ target, space }: CountProps) {
  const { automations } = useAvalonEngineAutomations(target, space);
  if (automations._tag !== "ready") return null;
  const { on, stuck } = avalonManageAutomations(automations.value.triggers);
  return <TabBadge count={on} waits={stuck} />;
}

function MailCount({ target, space }: CountProps) {
  const { feeds } = useAvalonEngineFeeds(target, space);
  if (feeds._tag !== "ready") return null;
  return <TabBadge count={avalonManageHeld(feeds.value.feeds)} waits />;
}

function VersionCount({ target, space }: CountProps) {
  const { versions } = useAvalonEngineVersions(target, space);
  if (versions._tag !== "ready") return null;
  return <TabBadge count={avalonManageVersion(versions.value.versions) ?? 0} />;
}

function TabBadge(props: { readonly count: number; readonly waits?: boolean }) {
  return props.count === 0 ? null : (
    <Badge size="sm" variant={props.waits === true ? "warning" : "secondary"} className="-ms-1">
      {props.count}
    </Badge>
  );
}
