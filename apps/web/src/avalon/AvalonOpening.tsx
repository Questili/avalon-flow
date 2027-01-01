import { AVALON_READ_COPY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { deadlineAfter } from "@t3tools/client-runtime/clock";
import { useMessages } from "gt-react";
import { useState } from "react";

import { Button } from "../components/ui/button";
import { useDeadlinePassed } from "../hooks/useDeadline";
import { avalonOpeningLineIn } from "./avalonOpeningTime";

/**
 * The page's splash, kept up by the app while it can't yet tell what to open: the same mark in the
 * same place, and after a few seconds one line. `stalled` adds a way to start again.
 */
export function AvalonOpening({ stalled = false }: { readonly stalled?: boolean }) {
  const m = useMessages();
  const [deadline] = useState(() => deadlineAfter(avalonOpeningLineIn(performance.now())));
  const late = useDeadlinePassed(deadline) || stalled;
  return (
    <main className="flex h-dvh items-center justify-center bg-background text-foreground">
      <div className="relative flex size-24 items-center justify-center">
        <img src="/apple-touch-icon.png" alt="Avalon Flow" className="size-16 object-contain" />
        <div className="absolute top-full mt-2 flex w-[min(280px,80vw)] flex-col items-center gap-3 text-center">
          <p role="status" className="text-sm opacity-70">
            {late ? m(AVALON_READ_COPY.slow) : null}
          </p>
          {stalled ? (
            <Button size="sm" variant="outline" onClick={() => window.location.reload()}>
              {m(AVALON_READ_COPY.retry)}
            </Button>
          ) : null}
        </div>
      </div>
    </main>
  );
}
