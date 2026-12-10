import { KIN_SOCIAL_PLATFORM_LABELS, type KinSocialPlatform } from "@t3tools/contracts";

/** Caption limits shared by posting and draft approval. Conservative on purpose. */
export const PLATFORM_RULES = {
  instagram: { label: KIN_SOCIAL_PLATFORM_LABELS.instagram, caption: 2200 },
  facebook: { label: KIN_SOCIAL_PLATFORM_LABELS.facebook, caption: 60000 },
  linkedin: { label: KIN_SOCIAL_PLATFORM_LABELS.linkedin, caption: 3000 },
  twitter: { label: KIN_SOCIAL_PLATFORM_LABELS.twitter, caption: 280 },
  threads: { label: KIN_SOCIAL_PLATFORM_LABELS.threads, caption: 500 },
  tiktok: { label: KIN_SOCIAL_PLATFORM_LABELS.tiktok, caption: 2200 },
  youtube: { label: KIN_SOCIAL_PLATFORM_LABELS.youtube, caption: 5000 },
  pinterest: { label: KIN_SOCIAL_PLATFORM_LABELS.pinterest, caption: 500 },
  bluesky: { label: KIN_SOCIAL_PLATFORM_LABELS.bluesky, caption: 300 },
  googlebusiness: { label: KIN_SOCIAL_PLATFORM_LABELS.googlebusiness, caption: 1500 },
} satisfies Record<KinSocialPlatform, { readonly label: string; readonly caption: number }>;
