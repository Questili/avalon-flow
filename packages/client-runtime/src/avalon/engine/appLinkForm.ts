import type { AvalonEngineAppLink } from "@t3tools/contracts/avalonEngineSync";
import { useState } from "react";

interface Words {
  readonly name: string;
  readonly url: string;
}
const wordsOf = (link: AvalonEngineAppLink | undefined): Words => ({
  name: link?.name ?? "",
  url: link?.url ?? "",
});
type Moved = "both" | "beside" | null;

/**
 * What they typed on `from`, on top of the link that is live now. The name and the address each
 * stand alone. Where the link is gone, both stay as they are, so a save can add it again.
 */
export function avalonAppLinkCarried(
  from: Words,
  typed: Words,
  live: Words,
): Words & { readonly moved: Moved } {
  const parts = ["name", "url"] as const;
  const mine = parts.filter((part) => typed[part].trim() !== from[part]);
  if (mine.length === 0 || parts.every((part) => typed[part].trim() === live[part]))
    return { ...live, moved: null };
  if (live.name === "" && live.url === "") return { ...typed, moved: "both" };
  const isMine = (part: keyof Words) => mine.includes(part);
  return {
    name: isMine("name") ? typed.name : live.name,
    url: isMine("url") ? typed.url : live.url,
    moved: mine.some((part) => live[part] !== from[part] && live[part] !== typed[part].trim())
      ? "both"
      : "beside",
  };
}

/** The link to a Space's app while an owner types it. What they typed stays when it changes meanwhile. */
export function useAvalonAppLinkForm(link: AvalonEngineAppLink | undefined) {
  const live = wordsOf(link);
  const [form, setForm] = useState<Words & { readonly from: Words; readonly moved: Moved }>({
    from: live,
    ...live,
    moved: null,
  });
  if (form.from.name !== live.name || form.from.url !== live.url)
    setForm({ from: live, ...avalonAppLinkCarried(form.from, form, live) });
  const next = { name: form.name.trim(), url: form.url.trim() };
  const isSame = next.name === live.name && next.url === live.url;
  return {
    name: form.name,
    url: form.url,
    setName: (name: string) => setForm((was) => ({ ...was, name })),
    setUrl: (url: string) => setForm((was) => ({ ...was, url })),
    next,
    isSame,
    /** Another link is live than the one they started from: `both` changed a part of it, or only one did. */
    moved: isSame ? null : form.moved,
  };
}
