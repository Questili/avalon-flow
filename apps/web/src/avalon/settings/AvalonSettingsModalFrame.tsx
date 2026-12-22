import { useLocation, useRouter } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { AppRouteModal, AppRouteModalClose } from "../../components/AppRouteModal";
import { avalonLazy, AvalonLazy } from "../AvalonLazy";
import { closeAvalonSettings, avalonSettingsSectionIn } from "../avalonSettingsAddress";
import { AvalonSettingsLoading } from "./AvalonSettingsLayout";

export const AVALON_SETTINGS_TITLE = "Settings";

const AvalonSettingsModalBody = avalonLazy(() =>
  import("../AvalonSettingsView").then((module) => ({ default: module.AvalonSettingsModalBody })),
);

export function AvalonSettingsModalHost() {
  const section = useLocation({
    select: (location) => avalonSettingsSectionIn(location.searchStr),
  });
  const router = useRouter();
  if (section === null) return null;
  return (
    <AppRouteModal
      label={AVALON_SETTINGS_TITLE}
      onClose={() => closeAvalonSettings(router.history)}
    >
      <AvalonLazy
        fallback={
          <AvalonSettingsModalFrame>
            <AvalonSettingsLoading />
          </AvalonSettingsModalFrame>
        }
        Frame={AvalonSettingsModalFrame}
      >
        <AvalonSettingsModalBody section={section} />
      </AvalonLazy>
    </AppRouteModal>
  );
}

export function AvalonSettingsModalFrame({ children }: { readonly children: ReactNode }) {
  return (
    <>
      <header className="flex h-12 shrink-0 items-center justify-between border-b ps-5 pe-2">
        <h1 className="text-sm font-medium">{AVALON_SETTINGS_TITLE}</h1>
        <AppRouteModalClose />
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
    </>
  );
}
