import {
  KIN_GUIDE_CONTEXT_TOPIC,
  KIN_GUIDE_COPY,
  type KinGuideContext,
} from "@t3tools/client-runtime/kin/kinGuides";
import { useRouter } from "@tanstack/react-router";
import { useMessages } from "gt-react";
import { BookOpenIcon } from "lucide-react";

import { openKinSettings } from "./kinSettingsAddress";

/** Quiet contextual link that opens Guides straight at the matching topic. */
export function KinGuideLink(props: { readonly context: KinGuideContext }) {
  const router = useRouter();
  const m = useMessages();
  const topic = KIN_GUIDE_CONTEXT_TOPIC[props.context];
  return (
    <button
      type="button"
      onClick={() => openKinSettings(router.history, "guides", topic)}
      className="inline-flex items-center gap-1.5 rounded-sm text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
    >
      <BookOpenIcon aria-hidden className="size-3.5 shrink-0" />
      <span>{m(KIN_GUIDE_COPY.howThisWorks)}</span>
    </button>
  );
}
