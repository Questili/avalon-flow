import { SettingsIcon } from "lucide-react";
import { createContext, use } from "react";

export const KinComputerAttention = createContext(false);

export function KinSettingsIcon() {
  const attention = use(KinComputerAttention);
  return (
    <span className="relative inline-flex">
      <SettingsIcon className="size-4" />
      {attention ? (
        <span className="absolute -right-1 -top-1 size-2 rounded-full bg-destructive" />
      ) : null}
    </span>
  );
}
