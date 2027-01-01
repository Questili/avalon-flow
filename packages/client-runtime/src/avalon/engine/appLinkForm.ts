import type { AvalonEngineAppLink } from "@t3tools/contracts/avalonEngineSync";
import { useState } from "react";

const wordsOf = (link: AvalonEngineAppLink | undefined) => ({
  name: link?.name ?? "",
  url: link?.url ?? "",
});

/** The link to a Space's app while an owner types it. What they typed stays when it changes meanwhile. */
export function useAvalonAppLinkForm(link: AvalonEngineAppLink | undefined) {
  const live = wordsOf(link);
  const [form, setForm] = useState({ from: live, ...live, moved: false });
  const isSameAs = (one: typeof live) =>
    form.name.trim() === one.name && form.url.trim() === one.url;
  const isSame = isSameAs(live);
  if (form.from.name !== live.name || form.from.url !== live.url)
    setForm(
      isSame || isSameAs(form.from)
        ? { from: live, ...live, moved: false }
        : { ...form, from: live, moved: true },
    );
  return {
    name: form.name,
    url: form.url,
    setName: (name: string) => setForm((was) => ({ ...was, name })),
    setUrl: (url: string) => setForm((was) => ({ ...was, url })),
    next: { name: form.name.trim(), url: form.url.trim() },
    isSame,
    /** Another link is live than the one they started from, and theirs differs from it. */
    moved: form.moved && !isSame,
  };
}
