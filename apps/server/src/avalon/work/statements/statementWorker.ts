import * as NodeBuffer from "node:buffer";

import { readPdfPages, readSheetFile, readStatementFile } from "./statementFiles.ts";

/**
 * The reader process's side: stdin carries a 4-byte length, the password's UTF-8 bytes and then
 * the file; stdout carries the outcome as one JSON document. The password lives only here.
 */
export const runStatementWorker = async () => {
  // pdf.js reports through the console; only the outcome may reach stdout.
  const quiet = () => undefined;
  console.log = quiet;
  console.info = quiet;
  console.warn = quiet;
  console.debug = quiet;
  const chunks: Array<NodeBuffer.Buffer> = [];
  for await (const chunk of process.stdin) chunks.push(chunk as NodeBuffer.Buffer);
  const input = NodeBuffer.Buffer.concat(chunks);
  const length = input.readUInt32LE(0);
  const password = length === 0 ? undefined : input.subarray(4, 4 + length).toString("utf8");
  input.fill(0, 4, 4 + length);
  const given = (name: string) =>
    process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
  const code = (name: string) => {
    const found = given(name);
    return found !== undefined && /^[A-Z]{3}$/.test(found) ? found : undefined;
  };
  const home = code("home");
  const decimal = given("decimal");
  const sheet = given("sheet");
  const [bytes, base] = [
    new Uint8Array(input.subarray(4 + length)),
    {
      decimalMark: decimal === "." || decimal === "," ? decimal : undefined,
      precheck: !process.argv.includes("--no-precheck"),
      ...(home === undefined ? {} : { home }),
    },
  ];
  const outcome = process.argv.includes("--pages")
    ? await readPdfPages(bytes)
    : process.argv.includes("--own")
      ? await readStatementFile(bytes, password, {
          ...base,
          own: {
            dates: (["dmy", "mdy", "ymd"] as const).find((order) => order === given("dates")),
            currency: code("currency"),
            way: (["debit", "credit"] as const).find((way) => way === given("way")),
          },
        })
      : await readSheetFile(bytes, password, {
          ...base,
          ...(sheet === undefined ? {} : { sheet: decodeURIComponent(sheet) }),
        });
  process.stdout.write(JSON.stringify(outcome));
};
