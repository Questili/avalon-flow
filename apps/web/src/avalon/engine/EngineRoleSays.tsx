import { AVALON_ENGINE_MANAGE_COPY } from "@t3tools/client-runtime/avalon/engine/manageCopy";
import type { AvalonEngineRole, AvalonEngineRoleLine } from "@t3tools/contracts/avalonEngine";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";

/** Kinds a role can say outright before the rest wait behind a tap. */
const SHOWN = 3;

/**
 * What a role gives, in the host's words: one line, and every right in every Space it reaches once
 * asked. A host that sends no line has the rights said outright.
 */
export function EngineRoleSays(props: {
  readonly role: Pick<AvalonEngineRole, "name" | "glance" | "in">;
  /** Its line stands above already. */
  readonly isSaid?: boolean;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const { name, glance, in: parts } = props.role;
  const every = (
    <div className="flex flex-col gap-3.5">
      {parts.map((part) => (
        <div key={part.space} className="flex flex-col gap-1.5">
          {parts.length === 1 || part.says[0]?.of === part.name ? null : (
            <h4 className="text-xs font-medium text-muted-foreground">{part.name}</h4>
          )}
          <EngineRoleLines lines={part.says} />
        </div>
      ))}
    </div>
  );
  if (glance === undefined) return every;
  return (
    <div className="flex flex-col items-start gap-1.5 text-start">
      {props.isSaid === true ? null : (
        <p className="text-pretty text-sm text-muted-foreground wrap-anywhere">{glance}</p>
      )}
      <Button
        size="xs"
        variant="ghost-muted"
        className="-ms-2"
        aria-expanded={open}
        aria-label={gt`What ${{ role: name }} can see and do`}
        onClick={() => setOpen(!open)}
      >
        {open ? gt`Show less` : gt`Details`}
      </Button>
      {open ? every : null}
    </div>
  );
}

export function EngineRoleLines(props: { readonly lines: ReadonlyArray<AvalonEngineRoleLine> }) {
  const gt = useGT();
  const m = useMessages();
  const [all, setAll] = useState(false);
  const { lines } = props;
  if (lines.length === 0)
    return (
      <p className="text-sm text-muted-foreground">
        {m(AVALON_ENGINE_MANAGE_COPY.thisOpensNothingYet)}
      </p>
    );
  const shown = all || lines.length <= SHOWN + 1 ? lines : lines.slice(0, SHOWN);
  return (
    <div className="flex flex-col gap-2.5">
      <dl className="flex flex-col gap-2.5 text-start text-sm">
        {shown.map((line) => (
          <RoleLine key={line.of} line={line} />
        ))}
      </dl>
      {shown.length === lines.length ? null : (
        <Button size="xs" variant="outline" className="self-start" onClick={() => setAll(true)}>
          {gt`Show ${{ count: lines.length - shown.length }} more`}
        </Button>
      )}
    </div>
  );
}

function RoleLine(props: { readonly line: AvalonEngineRoleLine }) {
  const { line } = props;
  const gt = useGT();
  const m = useMessages();
  const [open, setOpen] = useState(false);
  const behind = [
    ...(line.hidden === undefined ? [] : [line.hidden.join(", ")]),
    ...(line.more ?? []),
  ];
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="font-medium text-foreground">{line.of}</dt>
      <dd className="text-pretty text-muted-foreground wrap-anywhere">
        {gt`Sees: ${{ what: line.shows ?? line.sees }}`}
      </dd>
      {line.shows === undefined ? null : (
        <dd className="text-pretty text-muted-foreground wrap-anywhere">
          {m(AVALON_ENGINE_MANAGE_COPY.whichOnes(line.sees))}
        </dd>
      )}
      <dd className="text-pretty text-muted-foreground wrap-anywhere">
        {line.can === undefined
          ? m(AVALON_ENGINE_MANAGE_COPY.canOnlyLook)
          : gt`Can: ${{ what: line.can }}`}
      </dd>
      {behind.length === 0 ? null : (
        <dd className="flex flex-col items-start gap-1.5 text-muted-foreground">
          <Button
            size="xs"
            variant="ghost-muted"
            className="-ms-2"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            {open
              ? gt`Show less`
              : line.hides === undefined
                ? gt`Details`
                : m(AVALON_ENGINE_MANAGE_COPY.cantSee(line.hides))}
          </Button>
          {open
            ? behind.map((words) => (
                <p key={words} className="text-pretty wrap-anywhere">
                  {words}
                </p>
              ))
            : null}
        </dd>
      )}
    </div>
  );
}
