import * as Stream from "effect/Stream";

import { subscribeDynamicWithInput } from "../rpc/index.ts";

export const subscribeAvalonDynamic = <Tag extends Parameters<typeof subscribeDynamicWithInput>[0]>(
  ...args: Parameters<typeof subscribeDynamicWithInput<Tag>>
) => subscribeDynamicWithInput(...args).pipe(Stream.map(([, value]) => value));
