import { createContext, use, useEffect, useState, type ReactNode } from "react";
import { View } from "react-native";

const CoverContext = createContext<(() => () => void) | null>(null);

/**
 * What a sheet can open over: the app's screens, or another sheet. Android draws a sheet in a window
 * of its own and leaves what is behind it readable by TalkBack, so this hides it while one is up.
 * Only Android's files use it: iOS hides what is behind a sheet by itself.
 */
export function AvalonSheetGround(props: {
  readonly children: ReactNode;
  readonly className?: string;
}) {
  const [sheets, setSheets] = useState(0);
  const [cover] = useState(() => () => {
    setSheets((count) => count + 1);
    return () => setSheets((count) => count - 1);
  });
  return (
    <CoverContext value={cover}>
      <View
        collapsable={false}
        className={props.className ?? "flex-1"}
        importantForAccessibility={sheets > 0 ? "no-hide-descendants" : "auto"}
      >
        {props.children}
      </View>
    </CoverContext>
  );
}

/** Hides what the sheet stands over for as long as it is open. */
export function useAvalonSheetCover(open: boolean) {
  const cover = use(CoverContext);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the screens behind leave Android's accessibility tree only while the sheet's window is up
  useEffect(() => (open && cover !== null ? cover() : undefined), [cover, open]);
}
