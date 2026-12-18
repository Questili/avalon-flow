import { useAtomValue } from "@effect/atom-react";
import { useLocation, useRouter } from "@tanstack/react-router";
import { useEffect } from "react";

import { appAtomRegistry } from "../rpc/atomRegistry";
import { kinGroupFormAtom } from "./kinGroupForm";
import { kinLeadFormAtom } from "./kinLeadForm";
import { kinPeoplePickAtom } from "./kinPeoplePickerState";
import { kinLazy, KinLazy } from "./KinLazy";
import { KinLoadingLine } from "./KinPageLine";
import { kinProfileSheetAtom, PROFILE_PARAM, setKinProfileHistory } from "./kinProfileState";

const KinProfileSheetLazy = kinLazy(() =>
  import("./KinProfileSheet").then((module) => ({ default: module.KinProfileSheetHost })),
);

/** Keeps the profile router history attached and loads the profile sheet only while open. */
export function KinProfileSheetGate() {
  const target = useAtomValue(kinProfileSheetAtom);
  const router = useRouter();
  const shown = useLocation({
    select: (location) => new URLSearchParams(location.searchStr).get(PROFILE_PARAM),
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands the router's history to `openKinProfile` before the profile sheet chunk loads
  useEffect(() => {
    setKinProfileHistory(router.history);
    return () => {
      setKinProfileHistory(null);
    };
  }, [router]);
  // A New group, New lead, or Message someone sheet stays on top alone; the profile comes after.
  const groupForm = useAtomValue(kinGroupFormAtom);
  const leadForm = useAtomValue(kinLeadFormAtom);
  const peoplePick = useAtomValue(kinPeoplePickAtom);
  if (
    target === null ||
    shown !== target.personId ||
    groupForm !== null ||
    leadForm !== null ||
    peoplePick !== null
  )
    return null;
  return (
    <KinLazy
      line
      fallback={<KinLoadingLine />}
      onDismiss={() => appAtomRegistry.set(kinProfileSheetAtom, null)}
    >
      <KinProfileSheetLazy />
    </KinLazy>
  );
}
