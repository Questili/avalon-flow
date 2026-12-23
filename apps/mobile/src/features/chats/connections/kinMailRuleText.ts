import { kinMailRuleBreaks } from "@t3tools/client-runtime/kin/kinMailRules";

const WRAP = String.fromCharCode(0x200b);

/** An address or domain wraps only after `@` and `.`: a zero-width space marks each place. */
export const kinPhoneBreakable = (text: string) => kinMailRuleBreaks(text).join(WRAP);
