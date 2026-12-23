import {
  avalonMailRuleBreaks,
  type AvalonMailRuleRowView,
} from "@t3tools/client-runtime/avalon/avalonMailRules";

const WRAP = String.fromCharCode(0x200b);

/** An address or domain wraps only after `@` and `.`: a zero-width space marks each place. */
export const avalonPhoneBreakable = (text: string) => avalonMailRuleBreaks(text).join(WRAP);

/** A rule row's description: whose, its lead and words, why it isn't running, this month's runs. */
export const avalonMailRulePhoneLines = (
  row: Pick<AvalonMailRuleRowView, "does" | "counts"> &
    Partial<Pick<AvalonMailRuleRowView, "by">> & {
      readonly state: Pick<AvalonMailRuleRowView["state"], "detail">;
    },
) =>
  [row.by ?? null, row.does, row.state.detail, row.counts]
    .filter((line) => line !== null)
    .join("\n");
