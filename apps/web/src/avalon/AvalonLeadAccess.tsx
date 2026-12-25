import { createContext, useContext, type ReactNode } from "react";

import { cn } from "../lib/utils";
import { AvalonSettingsSection } from "./settings/AvalonSettingsLayout";

/** Where an agent's page is drawn: in a sheet over its chat, or as a page inside Settings. */
export const AvalonAgentLook = createContext<"sheet" | "settings">("sheet");

/** A section of an agent's page: a small title, an optional action beside it, then its body. */
export function AvalonAgentSection(props: {
  readonly title: string;
  readonly action?: ReactNode;
  readonly children: ReactNode;
}) {
  if (useContext(AvalonAgentLook) === "settings")
    return (
      <AvalonSettingsSection title={props.title} action={props.action ?? undefined}>
        <div className="flex flex-col gap-2 px-4 py-3">{props.children}</div>
      </AvalonSettingsSection>
    );
  return (
    <section className="flex flex-col gap-2">
      <div className="flex min-h-6 items-center justify-between gap-2">
        <h3 className="text-xs font-medium text-muted-foreground">{props.title}</h3>
        {props.action}
      </div>
      {props.children}
    </section>
  );
}

/** Long text in a section: boxed in the sheet, bare in Settings, whose sections are cards already. */
export function AvalonAgentText(props: {
  readonly scroll?: boolean;
  readonly children: ReactNode;
}) {
  const boxed = useContext(AvalonAgentLook) === "sheet";
  return (
    <div
      className={cn(
        "text-sm",
        boxed && "rounded-md border border-border px-3 py-2",
        props.scroll === true && "max-h-96 overflow-y-auto",
      )}
    >
      {props.children}
    </div>
  );
}
