import { useAtomValue } from "@effect/atom-react";
import {
  AVALON_DOC_READERS,
  avalonDocReaders,
  type AvalonDocReaders,
} from "@t3tools/client-runtime/avalon/avalonDocs";
import type { AvalonWorkNames } from "@t3tools/client-runtime/avalon/avalonWork";
import type { AvalonDocDetail } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { ChevronDownIcon } from "lucide-react";
import { useMessages } from "gt-react";
import { useState } from "react";

import { Button } from "../components/ui/button";
import { Menu, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "../components/ui/menu";
import { useAtomCommand } from "../state/use-atom-command";
import { avalonClient } from "./avalonClient";
import type { AvalonWorkTarget } from "./useAvalonWork";

/** Who can read a teammate's doc, with a Change menu for the choices the host allows this viewer. */
export function AvalonDocReadersRow(
  props: AvalonWorkTarget & {
    readonly doc: Pick<
      AvalonDocDetail,
      | "key"
      | "rev"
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
  const { environmentId, orgId, doc } = props;
  const canChange = useAtomValue(avalonClient.docReaders.permissionAtom(environmentId));
  const setReaders = useAtomCommand(avalonClient.docReaders, { reportFailure: false });
  // What was asked, held only until the host's read moves past the revision it was asked from.
  const [asked, setAsked] = useState<{
    readonly to: AvalonDocReaders;
    readonly from: AvalonDocReaders;
    readonly rev: number;
  } | null>(null);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const current =
    asked !== null && asked.from === doc.readers && asked.rev === doc.rev ? asked.to : doc.readers;
  const readers = avalonDocReaders(
    { ...doc, readers: current, readersCan: canChange ? doc.readersCan : [] },
    props.names,
    m,
  );
  if (readers === null) return null;
  const pick = (to: AvalonDocReaders) => {
    if (props.disabled || pending || doc.readers === undefined || to === readers.current) return;
    setAsked({ to, from: doc.readers, rev: doc.rev });
    setPending(true);
    setFailed(false);
    void setReaders({
      environmentId,
      input: { orgId, key: doc.key, to, rev: doc.rev },
    }).then((outcome) => {
      const refused = AsyncResult.isFailure(outcome);
      setFailed(refused);
      setPending(false);
      if (refused) setAsked(null);
      props.onSettled();
    });
  };
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="text-sm font-medium text-foreground">{AVALON_DOC_READERS.title}</span>
        <p className="text-xs text-muted-foreground">
          {failed ? AVALON_DOC_READERS.failed : readers.answer}
        </p>
      </div>
      {readers.choices.length === 0 ? null : (
        <Menu>
          <MenuTrigger
            render={
              <Button
                size="xs"
                variant="outline"
                disabled={props.disabled || pending}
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
    </div>
  );
}
