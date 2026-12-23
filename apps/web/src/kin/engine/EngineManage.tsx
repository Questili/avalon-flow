import { useAtomValue } from "@effect/atom-react";
import { useRouter } from "@tanstack/react-router";
import { KIN_OUTSIDE_COPY } from "@t3tools/client-runtime/kin/engine/outside";
import { useGT, useMessages } from "gt-react";
import {
  ChevronLeftIcon,
  EllipsisIcon,
  HistoryIcon,
  LinkIcon,
  MailIcon,
  PauseIcon,
  SlidersHorizontalIcon,
  UsersRoundIcon,
  ZapIcon,
} from "lucide-react";
import { useRef, useState } from "react";

import { Button } from "../../components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../../components/ui/menu";
import {
  Sheet,
  SheetDescription,
  SheetHeader,
  SheetPopup,
  SheetTitle,
} from "../../components/ui/sheet";
import { Toggle, ToggleGroup } from "../../components/ui/toggle-group";
import { useKinOwnerLevel } from "../useKinOwnerLevel";
import { EngineAdjust } from "./EngineAdjust";
import type { EngineManagePartProps } from "./engineHost";
import { kinEngineShownAtom } from "./kinEngineHooks";
import { EngineManageAutomations } from "./EngineManageAutomations";
import { EngineLinksSheet } from "./EngineLinks";
import { intoView } from "./engineManageParts";
import { EngineManageMail } from "./EngineManageMail";
import { EngineManagePeople } from "./EngineManagePeople";
import { EngineManageStatus } from "./EngineManageStatus";
import { EngineManageVersions } from "./EngineManageVersions";
import { EnginePlaceItems } from "./EnginePlace";
import {
  EngineTransferItems,
  EngineTransferSheets,
  type EngineTransferSheet,
} from "./EngineTransferMenu";

const PARTS = ["people", "settings", "automations", "mail", "versions", "status"] as const;
type Part = (typeof PARTS)[number];

/** A Space's own menu. Whoever runs the company also manages the Space from it. */
export function EngineManageMenu(props: EngineManagePartProps) {
  const gt = useGT();
  const { space } = props;
  /** The Space inside this one that the sheet moved on to. */
  const [inner, setInner] = useState<string | null>(null);
  const inside = useAtomValue(kinEngineShownAtom(props.target)).spaces.filter(
    (one) => one.inside?.space === space.space,
  );
  const managed = inside.find((one) => one.space === inner) ?? space;
  const managing = { ...props, space: managed };
  const owner = useKinOwnerLevel(props.target.environmentId);
  const m = useMessages();
  const [linking, setLinking] = useState(false);
  const [moving, setMoving] = useState<EngineTransferSheet | null>(null);
  const { history } = useRouter();
  const [part, setPart] = useState<Part>(() =>
    history.location.state.kinEngineSettings ? "settings" : "people",
  );
  const [open, setOpen] = useState(() => history.location.state.kinEngineSettings === true);
  const trigger = useRef<HTMLButtonElement>(null);
  const show = (next: Part) => {
    setInner(null);
    setPart(next);
    setOpen(true);
  };
  const close = () => {
    setOpen(false);
    // Closed once, it stays closed when this page is drawn again.
    const { href, state } = history.location;
    if (state.kinEngineSettings) history.replace(href, { ...state, kinEngineSettings: false });
  };
  const names: Record<Part, string> = {
    people: gt({ context: "tab, who can open a Space" })`People`,
    settings: gt({ context: "tab, edit a Space's words, steps, choices and fields" })`Settings`,
    automations: gt({ context: "tab, what a Space does by itself" })`Automations`,
    mail: gt({ context: "tab, mail that becomes records of a Space" })`From mail`,
    versions: gt({ context: "tab, a Space's published versions" })`Versions`,
    status: gt({ context: "tab, whether a Space is on, paused or archived" })`Status`,
  };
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
              <EllipsisIcon />
            </Button>
          }
        />
        <MenuPopup align="end">
          {owner ? (
            <>
              <MenuItem onClick={() => show("people")}>
                <UsersRoundIcon />
                {gt`Who can open it`}
              </MenuItem>
              <MenuItem onClick={() => show("settings")}>
                <SlidersHorizontalIcon />
                {gt`Settings`}
              </MenuItem>
              <MenuItem onClick={() => show("automations")}>
                <ZapIcon />
                {gt`What it does by itself`}
              </MenuItem>
              <MenuItem onClick={() => show("mail")}>
                <MailIcon />
                {gt`Records from mail`}
              </MenuItem>
              <MenuItem onClick={() => show("versions")}>
                <HistoryIcon />
                {gt`Versions`}
              </MenuItem>
              <MenuItem onClick={() => show("status")}>
                <PauseIcon />
                {space.paused ? gt`Turn on or archive` : gt`Pause or archive`}
              </MenuItem>
              <EnginePlaceItems target={props.target} space={space.space} />
              <MenuSeparator />
            </>
          ) : null}
          {space.links === true ? (
            <MenuItem onClick={() => setLinking(true)}>
              <LinkIcon />
              {m(KIN_OUTSIDE_COPY.menu)}
            </MenuItem>
          ) : null}
          <EngineTransferItems {...props} onOpen={setMoving} />
        </MenuPopup>
      </Menu>
      {space.links === true ? (
        <EngineLinksSheet
          target={props.target}
          space={space.space}
          zone={props.zone}
          online={props.online}
          open={linking}
          onClose={() => setLinking(false)}
          trigger={trigger}
        />
      ) : null}
      <EngineTransferSheets
        {...props}
        open={moving}
        onClose={() => setMoving(null)}
        trigger={trigger}
      />
      {owner ? (
        <Sheet open={open} onOpenChange={(next) => (next ? setOpen(true) : close())}>
          <SheetPopup side="right" finalFocus={trigger} className="max-w-xl">
            <SheetHeader>
              <SheetTitle className="me-8 wrap-anywhere">{gt`Manage ${managed.name}`}</SheetTitle>
              <SheetDescription>{gt`Only owners see this.`}</SheetDescription>
              {managed === space ? null : (
                <Button
                  size="sm"
                  variant="ghost-muted"
                  className="self-start"
                  onClick={() => setInner(null)}
                >
                  <ChevronLeftIcon className="rtl:-scale-x-100" />
                  {space.name}
                </Button>
              )}
              <div className="-mx-6 mt-2 overflow-x-auto px-6 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                <ToggleGroup
                  variant="segmented"
                  aria-label={gt`What to manage`}
                  value={[part]}
                  onValueChange={(values) => {
                    const next = PARTS.find((one) => one === values[0]);
                    if (next !== undefined) setPart(next);
                  }}
                >
                  {PARTS.map((one) => (
                    <Toggle key={one} ref={one === part ? intoView : undefined} value={one}>
                      {names[one]}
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
                  onInside={setInner}
                />
              ) : part === "settings" ? (
                <EngineAdjust {...managing} />
              ) : part === "automations" ? (
                <EngineManageAutomations {...managing} />
              ) : part === "mail" ? (
                <EngineManageMail {...managing} />
              ) : part === "versions" ? (
                <EngineManageVersions {...managing} />
              ) : (
                <EngineManageStatus {...managing} />
              )}
            </div>
          </SheetPopup>
        </Sheet>
      ) : null}
    </>
  );
}
