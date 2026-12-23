import { useNavigation } from "@react-navigation/native";
import { EnvironmentId, KinOrgId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react-native";
import type { ReactNode } from "react";

import { EmptyState } from "../../../components/ui/EmptyState";
import { Notice } from "../../../components/ui/Notice";
import { KinWorkFrame } from "./KinWorkPieces";

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(KinOrgId);

/** The company a link names; null when it names none. */
export function targetOf(params: { readonly environmentId: string; readonly orgId: string }) {
  const environmentId = Option.getOrNull(decodeEnvironmentId(params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(params.orgId));
  return environmentId === null || orgId === null ? null : { environmentId, orgId };
}

/** What a link shows when it is cut short or names nothing here. */
export function KinMissingLink() {
  const gt = useGT();
  return (
    <EmptyState
      variant="plain"
      title={gt`This link doesn't open anything`}
      detail={gt`Look for it in Chats, Files or Spaces.`}
    />
  );
}

export const NO_LINK = <KinMissingLink />;

/** Everything a form shows before it has what it edits. */
export function FormMessage(props: { readonly title: string; readonly children: ReactNode }) {
  const navigation = useNavigation();
  return (
    <KinWorkFrame title={props.title} onClose={() => navigation.goBack()}>
      {props.children}
    </KinWorkFrame>
  );
}

export function FormShell(props: {
  readonly title: string;
  readonly submit: string;
  readonly saving: boolean;
  readonly canSave: boolean;
  readonly problem: string | null;
  readonly onSave: () => void;
  readonly children: ReactNode;
}) {
  const navigation = useNavigation();
  return (
    <KinWorkFrame
      form
      showTop={props.problem}
      title={props.title}
      onClose={() => navigation.goBack()}
      confirm={{
        label: props.submit,
        onPress: props.onSave,
        loading: props.saving,
        disabled: !props.canSave || props.saving,
      }}
    >
      {props.problem === null ? null : <Notice message={props.problem} tone="danger" />}
      {props.children}
    </KinWorkFrame>
  );
}
