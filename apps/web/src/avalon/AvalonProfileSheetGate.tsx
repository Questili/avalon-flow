import { useAtomValue } from "@effect/atom-react";
import { useLocation, useRouter } from "@tanstack/react-router";
import { useEffect } from "react";

import { appAtomRegistry } from "../rpc/atomRegistry";
import { avalonGroupFormAtom } from "./avalonGroupForm";
import { avalonLeadFormAtom } from "./avalonLeadForm";
import { avalonPeoplePickAtom } from "./avalonPeoplePickerState";
import { avalonLazy, AvalonLazy } from "./AvalonLazy";
import { AvalonLoadingLine } from "./AvalonPageLine";
import {
  avalonProfileSheetAtom,
  PROFILE_PARAM,
  setAvalonProfileHistory,
} from "./avalonProfileState";

const AvalonProfileSheetLazy = avalonLazy(() =>
  import("./AvalonProfileSheet").then((module) => ({ default: module.AvalonProfileSheetHost })),
);

/** Keeps the profile router history attached and loads the profile sheet only while open. */
export function AvalonProfileSheetGate() {
  const target = useAtomValue(avalonProfileSheetAtom);
  const router = useRouter();
  const shown = useLocation({
    select: (location) => new URLSearchParams(location.searchStr).get(PROFILE_PARAM),
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands the router's history to `openAvalonProfile` before the profile sheet chunk loads
  useEffect(() => {
    setAvalonProfileHistory(router.history);
    return () => {
      setAvalonProfileHistory(null);
    };
  }, [router]);
  // A New group, New lead, or Message someone sheet stays on top alone; the profile comes after.
  const groupForm = useAtomValue(avalonGroupFormAtom);
  const leadForm = useAtomValue(avalonLeadFormAtom);
  const peoplePick = useAtomValue(avalonPeoplePickAtom);
  if (
    target === null ||
    shown !== target.personId ||
    groupForm !== null ||
    leadForm !== null ||
    peoplePick !== null
  )
    return null;
  return (
    <AvalonLazy
      line
      fallback={<AvalonLoadingLine />}
      onDismiss={() => appAtomRegistry.set(avalonProfileSheetAtom, null)}
    >
      <AvalonProfileSheetLazy />
    </AvalonLazy>
  );
}
