import {
  AVALON_CARD_BAR_COPY,
  type AvalonCardBar as AvalonCardBarView,
} from "@t3tools/client-runtime/avalon/avalonCardBar";
import { useMessages } from "gt-react";
import { EllipsisIcon, UserIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "../components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../components/ui/menu";
import { ACTION_ICONS } from "./avalonActionIcons";
import { AvalonPendingLabel } from "./AvalonPendingLabel";

const TONES = { main: "default", plain: "outline", quiet: "ghost-muted" } as const;

/** A card's buttons, the act first, and everything else under "…". */
export function AvalonCardBar(props: {
  readonly bar: AvalonCardBarView;
  /** The tap on its way, which holds the rest. */
  readonly pending: string | null;
  readonly disabled?: boolean;
  /** Who asked, as the last row under "…". */
  readonly askedBy?: string | null;
  /** The button whose box is open. */
  readonly open?: string | null;
  readonly size?: "xs-multiline" | "sm-multiline";
  readonly onPress: (id: string) => void;
  /** A link beside the buttons. */
  readonly children?: ReactNode;
}) {
  const m = useMessages();
  const { bar, pending } = props;
  const askedBy = props.askedBy ?? null;
  const held = props.disabled === true || pending !== null;
  const size = props.size ?? "sm-multiline";
  return (
    <div className="flex flex-col gap-1.5 pt-1">
      {bar.lines.map((line) => (
        <p key={line} className="text-xs text-muted-foreground">
          {line}
        </p>
      ))}
      <div className="flex flex-wrap items-center gap-1.5">
        {bar.buttons.map((button) => (
          <Button
            key={button.id}
            variant={TONES[button.tone]}
            size={size}
            // An answer is read whole before it is given, however long or narrow.
            className="max-w-full wrap-anywhere"
            aria-label={button.name}
            title={button.hint}
            aria-busy={pending === button.id}
            aria-expanded={props.open === button.id ? true : undefined}
            disabled={held || button.disabled === true}
            onClick={() => props.onPress(button.id)}
          >
            <AvalonPendingLabel pending={pending === button.id}>{button.label}</AvalonPendingLabel>
          </Button>
        ))}
        {props.children}
        {bar.rows.length === 0 && askedBy === null ? null : (
          <Menu>
            <MenuTrigger
              render={
                <Button
                  variant="ghost-muted"
                  size={size === "xs-multiline" ? "icon-xs" : "icon-sm"}
                  aria-label={m(AVALON_CARD_BAR_COPY.more)}
                />
              }
            >
              <EllipsisIcon aria-hidden />
            </MenuTrigger>
            <MenuPopup align="start">
              {bar.rows.map((row) => {
                const Icon = ACTION_ICONS[row.icon];
                return (
                  <MenuItem
                    key={row.id}
                    disabled={held || row.disabled === true}
                    onClick={() => props.onPress(row.id)}
                  >
                    <Icon aria-hidden />
                    {row.label}
                  </MenuItem>
                );
              })}
              {askedBy === null ? null : (
                <MenuItem disabled>
                  <UserIcon aria-hidden />
                  {askedBy}
                </MenuItem>
              )}
            </MenuPopup>
          </Menu>
        )}
      </div>
    </div>
  );
}
