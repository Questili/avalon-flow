import { useLocation, useRouter } from "@tanstack/react-router";
import { lazy, Suspense, type ReactNode } from "react";

import { AppRouteModal, AppRouteModalClose } from "../../components/AppRouteModal";
import { closeKinSettings, kinSettingsSectionIn } from "../kinSettingsAddress";
import { KinSettingsLoading } from "./KinSettingsLayout";

export const KIN_SETTINGS_TITLE = "Settings";

const KinSettingsModalBody = lazy(() =>
  import("../KinSettingsView").then((module) => ({ default: module.KinSettingsModalBody })),
);

export function KinSettingsModalHost() {
  const section = useLocation({ select: (location) => kinSettingsSectionIn(location.searchStr) });
  const router = useRouter();
  if (section === null) return null;
  return (
    <AppRouteModal label={KIN_SETTINGS_TITLE} onClose={() => closeKinSettings(router.history)}>
      <Suspense
        fallback={
          <KinSettingsModalFrame>
            <KinSettingsLoading />
          </KinSettingsModalFrame>
        }
      >
        <KinSettingsModalBody section={section} />
      </Suspense>
    </AppRouteModal>
  );
}

export function KinSettingsModalFrame({ children }: { readonly children: ReactNode }) {
  return (
    <>
      <header className="flex h-12 shrink-0 items-center justify-between border-b ps-5 pe-2">
        <h1 className="text-sm font-medium">{KIN_SETTINGS_TITLE}</h1>
        <AppRouteModalClose />
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
    </>
  );
}
