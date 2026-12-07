import { KinDocFile } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const decode = Schema.decodeUnknownOption(Schema.fromJsonString(KinDocFile));

export const docFileOf = (fileJson: string | null) =>
  fileJson === null ? undefined : Option.getOrUndefined(decode(fileJson));

export const privateDocFileRole = (category: string | null, file: KinDocFile | undefined) => {
  if (file === undefined) return undefined;
  if (file.source?.kind === "mail") return "mail";
  if (category === "quote") return "money.quotes";
  if (file.number !== null) return "money.invoices";
};
