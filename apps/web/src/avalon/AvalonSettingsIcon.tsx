import { AVALON_HOST_STATUS_COPY } from "@t3tools/client-runtime/avalon/avalonHostStatus";
import { useMessages } from "gt-react";
import { SettingsIcon } from "lucide-react";
import { createContext, use } from "react";

export const AvalonComputerAttention = createContext(false);

export function useAvalonSettingsLabel(label: string) {
  const m = useMessages();
  return use(AvalonComputerAttention) ? m(AVALON_HOST_STATUS_COPY.settingsAttention) : label;
}

export function AvalonSettingsIcon() {
  const attention = use(AvalonComputerAttention);
  return (
    <span className="relative inline-flex">
      <SettingsIcon className="size-4" />
      {attention ? (
        <span className="absolute -right-1 -top-1 size-2 rounded-full bg-destructive" />
      ) : null}
    </span>
  );
}
