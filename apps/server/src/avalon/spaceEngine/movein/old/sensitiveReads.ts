import { AvalonChatError } from "@t3tools/contracts";

/** A refusal that quotes something sensitive, so the tool marks the turn as a result would. */
export class SensitiveRefusal extends AvalonChatError {}
