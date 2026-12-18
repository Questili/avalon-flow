import {
  KIN_APPROVAL_STATE_TEXT,
  KIN_RETIRED_APPROVAL_NOTICE,
  type KinApprovalWidgetView,
} from "@t3tools/client-runtime/kin/kinApprovalPresentation";
import { useGT } from "gt-react-native";

import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";

export function KinApprovalCard(props: { readonly approval?: KinApprovalWidgetView }) {
  const gt = useGT();
  const approval = props.approval;
  const open = approval === undefined ? true : !approval.closed;
  const status =
    approval === undefined || approval.state === null
      ? null
      : KIN_APPROVAL_STATE_TEXT[approval.state];
  const body = open ? KIN_RETIRED_APPROVAL_NOTICE : (status ?? KIN_RETIRED_APPROVAL_NOTICE);
  const title = gt`Approval`;
  return (
    <View
      accessibilityLabel={`${title}. ${body}`}
      className="gap-1.5 rounded-[20px] border border-border bg-card-alt p-4"
    >
      <Text textRole="headline" className="font-t3-bold text-foreground">
        {title}
      </Text>
      <Text textRole="footnote" className="text-foreground-muted">
        {body}
      </Text>
    </View>
  );
}
