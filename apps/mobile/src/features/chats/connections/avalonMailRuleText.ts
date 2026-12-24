import { avalonMailRuleBreaks } from "@t3tools/client-runtime/avalon/avalonMailRules";

const WRAP = String.fromCharCode(0x200b);

/** An address or domain wraps only after `@` and `.`: a zero-width space marks each place. */
export const avalonPhoneBreakable = (text: string) => avalonMailRuleBreaks(text).join(WRAP);
