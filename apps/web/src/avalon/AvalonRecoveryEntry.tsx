import { AVALON_RECOVERY_COPY } from "@t3tools/client-runtime/avalon/avalonRecovery";
import { useMessages } from "gt-react";
import { type ReactNode, useState } from "react";

import { Button } from "../components/ui/button";
import { avalonLazy, AvalonLazy } from "./AvalonLazy";
import { AvalonLoadingLine } from "./AvalonPageLine";

const AvalonRecoveryRedeem = avalonLazy(() =>
  import("./AvalonRecoveryCode").then((module) => ({ default: module.AvalonRecoveryRedeem })),
);

/** The pairing page with a way in by recovery code under it. */
export function AvalonRecoveryEntry(props: { readonly children: ReactNode }) {
  const m = useMessages();
  const [using, setUsing] = useState(false);
  if (using) {
    return (
      <AvalonLazy fallback={<AvalonLoadingLine />} onDismiss={() => setUsing(false)}>
        <AvalonRecoveryRedeem onBack={() => setUsing(false)} />
      </AvalonLazy>
    );
  }
  return (
    <>
      {props.children}
      <div className="fixed inset-x-0 bottom-4 flex justify-center">
        <Button size="sm" variant="ghost" onClick={() => setUsing(true)}>
          {m(AVALON_RECOVERY_COPY.entry)}
        </Button>
      </div>
    </>
  );
}
