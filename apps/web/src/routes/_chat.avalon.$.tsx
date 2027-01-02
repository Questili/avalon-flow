import { createFileRoute } from "@tanstack/react-router";

import { AvalonNoSuchPage } from "../avalon/AvalonNoSuchPage";

// Any other address under /avalon. Without this one, `/avalon/x` reads as a coding thread's address.
export const Route = createFileRoute("/_chat/avalon/$")({ component: AvalonNoSuchPage });
