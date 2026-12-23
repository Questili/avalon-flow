import type { AvalonEngineCan } from "@t3tools/contracts";
import { useGT } from "gt-react";

import { NeedRow } from "../EngineNeeds";

/** What a Space can do once live, as the last thing read before the tap. */
export function DraftCan(props: { readonly can: AvalonEngineCan; readonly onConnect: () => void }) {
  const gt = useGT();
  const { can } = props;
  return (
    <section className="flex flex-col gap-3 border-t border-border/70 pt-4" data-engine-can>
      <h4 className="text-sm font-semibold text-foreground">{gt`What it can do`}</h4>
      <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-[8rem_minmax(0,1fr)]">
        <Fact name={gt`Who sees it`}>
          <p className="wrap-anywhere">{can.sees}</p>
        </Fact>
        <Fact name={can.itself.length === 0 ? gt`By itself` : gt`By itself, as you`}>
          {can.itself.length === 0 ? (
            <p>{gt`Nothing.`}</p>
          ) : (
            <ul className="flex flex-col gap-1.5">
              {can.itself.map((line) => (
                <li key={line} className="wrap-anywhere">
                  {line}
                </li>
              ))}
            </ul>
          )}
        </Fact>
        <Fact name={gt`Connects to`}>
          {can.connects.length === 0 ? (
            <p>{gt`Nothing outside the app.`}</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {can.connects.map((need) => (
                <li key={need.need}>
                  <NeedRow need={need} onConnect={props.onConnect} />
                </li>
              ))}
            </ul>
          )}
        </Fact>
      </dl>
    </section>
  );
}

function Fact(props: { readonly name: string; readonly children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1 sm:contents">
      <dt className="text-muted-foreground">{props.name}</dt>
      <dd className="min-w-0 text-foreground">{props.children}</dd>
    </div>
  );
}
