import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useRouter } from "@tanstack/react-router";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { createContext, use, useImperativeHandle, type ComponentProps } from "react";

import * as RouteModal from "../components/AppRouteModal";
import { closeAvalonSettings } from "./avalonSettingsAddress";

/** The computer an app page is about while Avalon's Settings draws it; null on the app's own pages. */
export const AvalonPanelComputer = createContext<EnvironmentId | null>(null);

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);

/** The computer an address names, or null when what it holds is no id at all. */
export const environmentIdIn = (raw: unknown) => Option.getOrNull(decodeEnvironmentId(raw));

export const useAvalonPanelComputer = () => use(AvalonPanelComputer);

type ModalProps = ComponentProps<typeof RouteModal.AppRouteModal>;

/** The app's route modal, or inside Avalon's Settings, which is a modal already, its content alone. */
export function AppRouteModal(props: ModalProps) {
  return useAvalonPanelComputer() === null ? (
    <RouteModal.AppRouteModal {...props} />
  ) : (
    <PanelInSettings actionsRef={props.actionsRef}>{props.children}</PanelInSettings>
  );
}

/** Settings' own header closes it, so a page inside it has no second close button. */
export function AppRouteModalClose() {
  return useAvalonPanelComputer() === null ? <RouteModal.AppRouteModalClose /> : null;
}

function PanelInSettings(props: {
  readonly actionsRef: ModalProps["actionsRef"] | undefined;
  readonly children: ModalProps["children"];
}) {
  const { history } = useRouter();
  // The shortcut that opened the page closes it again, as it closes the app's modal.
  useImperativeHandle(
    props.actionsRef,
    () => {
      const close = () => closeAvalonSettings(history);
      return { close, unmount: close };
    },
    [history],
  );
  return (
    // Settings' header already names the page, so its first crumb and the separator after it go.
    <div className="flex min-h-0 flex-1 flex-col [&_header_li:has(>h1)]:hidden [&_header_li:has(>h1)+li]:hidden">
      {props.children}
    </div>
  );
}
