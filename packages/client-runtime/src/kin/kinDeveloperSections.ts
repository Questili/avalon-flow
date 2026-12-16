export const KIN_DEVELOPER_SECTIONS = [
  "chat",
  "blocks",
  "turns",
  "messages",
  "notifications",
  "scheduled",
  "held",
  "allowances",
] as const;

export type KinDeveloperSection = (typeof KIN_DEVELOPER_SECTIONS)[number];

export const kinDeveloperSection = (value: string | null): KinDeveloperSection | null =>
  KIN_DEVELOPER_SECTIONS.find((section) => section === value) ?? null;
