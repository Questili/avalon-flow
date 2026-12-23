import { NavigationContext } from "@react-navigation/native";
import { requireNativeView, requireOptionalNativeModule } from "expo";
import { useGT } from "gt-react-native";
import { use, useEffect, useEffectEvent, useRef, useState, type Ref, type RefObject } from "react";
import { Platform, type ViewProps } from "react-native";
import type { SearchBarCommands } from "react-native-screens";

import type { AppBarSearch } from "../../../components/ui/AppBar.types";

// iOS 26 supports the placement item in the bottom toolbar only. Earlier systems
// use a normal navigation button to install and focus the same UIKit search field.
const placesSearch = Number.parseInt(String(Platform.Version), 10) >= 27;
type SearchEvents = { readonly observeSearch?: () => Promise<void> };
const SearchObserver = requireOptionalNativeModule("AvalonSearch")
  ? requireNativeView<
      ViewProps & {
        readonly ref?: Ref<SearchEvents>;
        readonly onSearchDismiss: () => void;
      }
    >("AvalonSearch", "SearchEvents")
  : null;

export function useAvalonHeaderSearch(
  ref: RefObject<SearchBarCommands | null>,
  search: AppBarSearch | undefined,
) {
  const gt = useGT();
  const navigation = use(NavigationContext);
  const events = useRef<SearchEvents>(null);
  const [open, setOpen] = useState(false);
  const top = search?.placement === "top";
  if (!top && open) setOpen(false);
  const installed = top && (placesSearch || open || search.value.length > 0);
  const observe = () => {
    // A view command can arrive just after a tab detached.
    void events.current?.observeSearch?.().catch(() => undefined);
  };
  const restore = useEffectEvent(() => {
    if (!search || !installed) return;
    ref.current?.setText(search.value);
    if (search.value) {
      ref.current?.setActive(true);
      observe();
    } else if (placesSearch) ref.current?.setActive(false);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- UIKit clears its field on push and reuses a controller between tabs
  useEffect(() => {
    if (!installed) return;
    let frame: number | undefined;
    const schedule = () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      frame = requestAnimationFrame(restore);
    };
    schedule();
    const unsubscribe = navigation?.addListener("focus", schedule);
    return () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      unsubscribe?.();
    };
  }, [installed, navigation]);
  const change = (text: string) => {
    if (!text) {
      setOpen(false);
      ref.current?.setActive(false);
    }
    search?.onChangeText(text);
  };
  return {
    search: !top ? search : installed ? { ...search, onChangeText: change } : undefined,
    action: !top
      ? undefined
      : placesSearch
        ? ("native" as const)
        : !installed
          ? {
              accessibilityLabel:
                search.accessibilityLabel ?? gt({ context: "search field placeholder" })`Search`,
              icon: "magnifyingglass" as const,
              separateBackground: false,
              onPress: () => setOpen(true),
            }
          : undefined,
    options: {
      avalonSearchFirst: placesSearch,
      placement: placesSearch ? ("integratedButton" as const) : ("inline" as const),
      autoFocus: open && !search?.value,
      obscureBackground: false,
      onFocus: observe,
    },
    observer:
      installed && SearchObserver ? (
        <SearchObserver
          ref={events}
          style={{ position: "absolute" }}
          onSearchDismiss={() => {
            if (navigation && !navigation.isFocused()) return;
            setOpen(false);
            if (search.value) search.onChangeText("");
          }}
        />
      ) : null,
  };
}
