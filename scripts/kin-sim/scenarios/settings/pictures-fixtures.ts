import { ORG } from "../../../kin-verify/instance.ts";
import { answer, tap } from "./fixtures.ts";

export const pictureService = answer("kin.pictures.get", {
  orgId: ORG,
  vendor: { label: "Ambermill Print Lab", keyUrl: "https://print.paper.example/keys" },
  connected: true,
  savedAt: "2026-12-01T09:00:00.000Z",
  model: "paper-fixture",
  monthlyLimit: 50,
  usedThisMonth: 44,
  unclearThisMonth: 3,
  resetsOn: "2027-01-01",
});
export const openPictureKey = tap("Key: Ambermill Print Lab");
