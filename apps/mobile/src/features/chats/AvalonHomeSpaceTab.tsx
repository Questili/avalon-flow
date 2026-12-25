import { useState } from "react";
import { View } from "react-native";

import { AvalonLivePage } from "./engine/AvalonEngineScreen";
import type { EngineAt } from "./engine/useEnginePlace";
import type { AvalonWorkTarget } from "./state/useAvalonWork";

/** A dock tab keeps its own place; records still push so Back returns to it. */
export function AvalonHomeSpaceTab(props: {
  readonly target: AvalonWorkTarget;
  readonly space: string;
  readonly opens: string;
  readonly title: string;
}) {
  const [asked, setAsked] = useState<EngineAt>({ space: props.opens });
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AvalonLivePage
        target={props.target}
        params={{ ...props.target, ...asked }}
        tab={{ space: props.space, title: props.title, onTab: setAsked }}
      />
    </View>
  );
}
