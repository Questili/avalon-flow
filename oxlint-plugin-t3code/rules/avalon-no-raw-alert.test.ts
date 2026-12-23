import { describe } from "@effect/vitest";

import { createOxlintRuleHarness } from "../test/utils.ts";

const rule = createOxlintRuleHarness("t3code/avalon-no-raw-alert");

describe("t3code/avalon-no-raw-alert", () => {
  rule.valid(
    "allows Dialog.alert and Dialog.confirm",
    `
      import * as Dialog from "../../components/ui/Dialog";
      Dialog.alert("Saved", "Changes were applied.");
      Dialog.confirm({ title: "Remove?", confirmText: "Remove", onConfirm: () => {} });
    `,
  );

  rule.valid(
    "allows unrelated .alert methods and Alert.prompt",
    `
      const notifier = { alert: (msg: string) => msg };
      notifier.alert("hi");
      Alert.prompt("Rename");
    `,
  );

  rule.invalid(
    "reports direct Alert.alert calls",
    `
      import { Alert } from "react-native";
      Alert.alert("Remove?", "This cannot be undone.");
    `,
  );

  rule.invalid(
    "reports computed Alert['alert'] calls",
    `
      import { Alert } from "react-native";
      Alert["alert"]("Failed");
    `,
  );

  rule.invalid(
    "reports aliased react-native Alert.alert calls",
    `
      import { Alert as RNAlert } from "react-native";
      RNAlert.alert("Failed");
    `,
  );
});
