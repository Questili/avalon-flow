/** Caption limits for draft approval. Conservative on purpose. */
export const PLATFORM_RULES = {
  instagram: { label: "Instagram", caption: 2200 },
  facebook: { label: "Facebook", caption: 60000 },
  linkedin: { label: "LinkedIn", caption: 3000 },
  twitter: { label: "X", caption: 280 },
  threads: { label: "Threads", caption: 500 },
  tiktok: { label: "TikTok", caption: 2200 },
  youtube: { label: "YouTube", caption: 5000 },
  pinterest: { label: "Pinterest", caption: 500 },
  bluesky: { label: "Bluesky", caption: 300 },
  googlebusiness: { label: "Google Business Profile", caption: 1500 },
} as const satisfies Record<string, { readonly label: string; readonly caption: number }>;

export const platformLabel = (on: string): string =>
  (PLATFORM_RULES as Record<string, { readonly label: string }>)[on]?.label ?? on;
