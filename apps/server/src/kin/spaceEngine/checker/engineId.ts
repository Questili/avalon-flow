// oxlint-disable effecttsgo/node-builtin-import -- only source runs reach this; the build replaces this module with the finished id.
import * as NodePath from "node:path";

import { engineFingerprint } from "./fingerprint.ts";

export const ENGINE_ID = engineFingerprint(NodePath.join(import.meta.dirname, ".."));
