import { ConnectionTransientError } from "@t3tools/client-runtime/connection";
import { translatableDetail, translatableError } from "@t3tools/client-runtime/errors";
import { attachmentUploadError } from "@t3tools/client-runtime/state/attachment-uploads";
import { mSource, msg } from "gt-react-native";
import { expect, it } from "vite-plus/test";

import { avalonUploadAttempts, avalonUploadProblem } from "./avalonUploadProblem";

const offline =
  "Nothing was uploaded. Couldn't reach Avalon Flow. If other websites open, ask whoever runs its computer to check it. If they don't, check your internet connection.";
const refused = msg`Upload failed for '${{ name: "Brief.pdf" }}' (${{ status: "503" }}).`;

it.each([
  ["the phone is off the host", new Error("anything"), false, offline],
  [
    "the transfer was cut off",
    new ConnectionTransientError({ reason: "transport", detail: "Netzwerkfehler" }),
    true,
    offline,
  ],
  [
    "the host answered that it can't",
    new ConnectionTransientError({
      reason: "remote-unavailable",
      httpStatus: 503,
      ...translatableDetail(refused),
    }),
    true,
    "Nothing was uploaded. Upload failed for 'Brief.pdf' (503).",
  ],
  [
    "the host refused the file",
    translatableError(refused),
    true,
    "Nothing was uploaded. Upload failed for 'Brief.pdf' (503).",
  ],
  [
    "the phone couldn't read the file",
    new Error("NSCocoaErrorDomain 260"),
    true,
    "Couldn't upload Brief.pdf, so nothing was uploaded.",
  ],
])("says what stopped an upload when %s", (_name, cause, connected, said) => {
  expect(
    avalonUploadProblem(attachmentUploadError(cause), { connected, name: "Brief.pdf" }, mSource),
  ).toBe(said);
});

it("counts each file as it is sent, from none again when the upload starts over", async () => {
  const said: Array<number> = [];
  const late: Array<() => void> = [];
  const upload = avalonUploadAttempts(
    async (_stopOn, sentOne) => {
      sentOne();
      sentOne();
      late.push(sentOne);
    },
    (sent) => said.push(sent),
  );
  await upload.send();
  await upload.send();
  // A file of the attempt given up on lands late.
  late[0]!();
  expect(said).toEqual([0, 1, 2, 0, 1, 2]);
});

it("names the file the last attempt stopped on, not one that then went through", async () => {
  const stops = [["Brief.pdf", "Plan.pdf"], ["Plan.pdf"], []];
  const upload = avalonUploadAttempts(async (stopOn) => {
    for (const name of stops.shift()!) stopOn(name);
  });
  await upload.send();
  expect(upload.stoppedOn()).toBe("Brief.pdf");
  await upload.send();
  expect(upload.stoppedOn()).toBe("Plan.pdf");
  await upload.send();
  expect(upload.stoppedOn()).toBeNull();
});
