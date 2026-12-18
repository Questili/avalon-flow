import { KIN_RECOVERY_COPY } from "@t3tools/client-runtime/kin/kinRecovery";
import { useMessages } from "gt-react";
import { type ReactNode, useState } from "react";

import { Button } from "../components/ui/button";
import { kinLazy, KinLazy } from "./KinLazy";
import { KinLoadingLine } from "./KinPageLine";

const KinRecoveryRedeem = kinLazy(() =>
  import("./KinRecoveryCode").then((module) => ({ default: module.KinRecoveryRedeem })),
);

/** The pairing page with a way in by recovery code under it. */
export function KinRecoveryEntry(props: { readonly children: ReactNode }) {
  const m = useMessages();
  const [using, setUsing] = useState(false);
  if (using) {
    return (
      <KinLazy fallback={<KinLoadingLine />} onDismiss={() => setUsing(false)}>
        <KinRecoveryRedeem onBack={() => setUsing(false)} />
      </KinLazy>
    );
  }
  return (
    <>
      {props.children}
      <div className="fixed inset-x-0 bottom-4 flex justify-center">
        <Button size="sm" variant="ghost" onClick={() => setUsing(true)}>
          {m(KIN_RECOVERY_COPY.entry)}
        </Button>
      </div>
    </>
  );
}
