import {
  AVALON_GUIDE_CONTEXT_TOPIC,
  AVALON_GUIDE_COPY,
  type AvalonGuideContext,
} from "@t3tools/client-runtime/avalon/avalonGuides";
import { useRouter } from "@tanstack/react-router";
import { useMessages } from "gt-react";
import { BookOpenIcon } from "lucide-react";

import { openAvalonSettings } from "./avalonSettingsAddress";

/** Quiet contextual link that opens Guides straight at the matching topic. */
export function AvalonGuideLink(props: { readonly context: AvalonGuideContext }) {
  const router = useRouter();
  const m = useMessages();
  const topic = AVALON_GUIDE_CONTEXT_TOPIC[props.context];
  return (
    <button
      type="button"
      onClick={() => openAvalonSettings(router.history, "guides", { find: topic })}
      className="inline-flex items-center gap-1.5 rounded-sm text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
    >
      <BookOpenIcon aria-hidden className="size-3.5 shrink-0" />
      <span>{m(AVALON_GUIDE_COPY.howThisWorks)}</span>
    </button>
  );
}
