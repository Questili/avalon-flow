import { useAtomValue } from "@effect/atom-react";
import {
  AVALON_DOC_READERS,
  avalonDocReaders,
  type AvalonDocReaders,
} from "@t3tools/client-runtime/avalon/avalonDocs";
import type { AvalonWorkNames } from "@t3tools/client-runtime/avalon/avalonWork";
import type { AvalonDocDetail } from "@t3tools/contracts/avalonDocs";
import { ChevronDownIcon } from "lucide-react";
import { useMessages } from "gt-react";

import { Button } from "../components/ui/button";
import { Menu, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "../components/ui/menu";
import { avalonClient } from "./avalonClient";
import { useAvalonDocOpening } from "./AvalonWiderDialog";
import type { AvalonWorkTarget } from "./useAvalonWork";

/** Who can read a teammate's doc, with a Change menu for the choices the host allows this viewer. */
export function AvalonDocReadersRow(
  props: AvalonWorkTarget & {
    readonly doc: Pick<
      AvalonDocDetail,
      | "key"
      | "title"
      | "version"
      | "latest"
      | "rev"
      | "priced"
      | "readers"
      | "readersCan"
      | "draftOf"
      | "project"
      | "party"
      | "owner"
      | "kindLabel"
    >;
    readonly names: AvalonWorkNames;
    readonly disabled: boolean;
    readonly onSettled: () => void;
  },
) {
  const m = useMessages();
  const { environmentId, doc } = props;
  const canChange = useAtomValue(avalonClient.docReaders.permissionAtom(environmentId));
  const opening = useAvalonDocOpening(props, doc, props.onSettled);
  const readers = avalonDocReaders(
    { ...doc, readersCan: canChange ? doc.readersCan : [] },
    props.names,
    m,
  );
  if (readers === null) return null;
  const pick = (to: AvalonDocReaders) => {
    if (props.disabled || opening.pending || to === readers.current) return;
    opening.change({ to, rev: doc.rev });
  };
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="text-sm font-medium text-foreground">{AVALON_DOC_READERS.title}</span>
        <p className="text-xs text-muted-foreground">{opening.problem ?? readers.answer}</p>
      </div>
      {readers.choices.length === 0 ? null : (
        <Menu>
          <MenuTrigger
            render={
              <Button
                size="xs"
                variant="outline"
                disabled={props.disabled || opening.pending}
                aria-label={`${AVALON_DOC_READERS.title}: ${readers.answer} ${AVALON_DOC_READERS.change}`}
              />
            }
          >
            {AVALON_DOC_READERS.change}
            <ChevronDownIcon />
          </MenuTrigger>
          <MenuPopup align="end">
            <MenuRadioGroup
              value={readers.current}
              onValueChange={(value) => {
                const to = readers.choices.find((choice) => choice.id === value)?.id;
                if (to !== undefined) pick(to);
              }}
            >
              {readers.choices.map((choice) => (
                <MenuRadioItem key={choice.id} value={choice.id} closeOnClick>
                  {choice.label}
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
          </MenuPopup>
        </Menu>
      )}
      {opening.dialog}
    </div>
  );
}
