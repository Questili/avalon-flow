import { Skeleton } from "../../components/ui/skeleton";
import { cn } from "../../lib/utils";
import { SPACE_RAISED, SPACE_WELL } from "./surfaces";

/**
 * A space's outline while it comes: a strip of figures, lanes and rows, at the width the page will
 * take, so nothing jumps when the blocks arrive.
 */
export function SpaceSkeleton() {
  return (
    <div className="flex flex-col gap-8" aria-hidden>
      <div
        className={cn(
          "grid grid-cols-2 gap-px overflow-hidden rounded-xl",
          SPACE_RAISED,
          "bg-border",
        )}
      >
        {["first", "second"].map((key) => (
          <div key={key} className="flex flex-col gap-3 bg-card p-4 sm:px-5">
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-7 w-36" />
          </div>
        ))}
      </div>
      <div className="flex flex-col gap-3">
        <Skeleton className="h-4 w-28" />
        <div className="flex gap-2.5 overflow-hidden sm:grid sm:grid-cols-4">
          {[
            { key: "a", cards: ["a1", "a2", "a3"] },
            { key: "b", cards: ["b1", "b2"] },
            { key: "c", cards: ["c1", "c2"] },
            { key: "d", cards: ["d1"] },
          ].map((lane) => (
            <div
              key={lane.key}
              className={cn(
                "flex w-[84%] shrink-0 flex-col gap-1.5 rounded-xl p-1.5 sm:w-auto",
                SPACE_WELL,
              )}
            >
              <Skeleton className="mx-2 my-2 h-3 w-20" />
              {lane.cards.map((card) => (
                <div key={card} className={cn("flex flex-col gap-2 rounded-lg p-3", SPACE_RAISED)}>
                  <Skeleton className="h-3.5 w-4/5" />
                  <Skeleton className="h-3 w-3/5" />
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
      <div className="flex flex-col gap-3">
        <Skeleton className="h-4 w-24" />
        <div className={cn("flex flex-col divide-y divide-border/70 rounded-xl", SPACE_RAISED)}>
          {["r1", "r2", "r3"].map((key) => (
            <div key={key} className="flex items-center gap-4 px-4 py-4">
              <Skeleton className="h-3.5 w-48" />
              <Skeleton className="ms-auto h-3 w-24" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
