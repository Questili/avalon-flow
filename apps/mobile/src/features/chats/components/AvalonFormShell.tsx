import { useNavigation } from "@react-navigation/native";
import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react-native";
import type { ReactNode } from "react";

import { EmptyState } from "../../../components/ui/EmptyState";
import { Notice } from "../../../components/ui/Notice";
import { AvalonWorkFrame } from "./AvalonWorkPieces";

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(AvalonOrgId);

/** The company a link names; null when it names none. */
export function targetOf(params: { readonly environmentId: string; readonly orgId: string }) {
  const environmentId = Option.getOrNull(decodeEnvironmentId(params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(params.orgId));
  return environmentId === null || orgId === null ? null : { environmentId, orgId };
}

/** What a link shows when it is cut short or names nothing here. */
export function AvalonMissingLink() {
  const gt = useGT();
  return (
    <EmptyState
      variant="plain"
      title={gt`This link doesn't open anything`}
      detail={gt`Look for it in Chats, Files or Spaces.`}
    />
  );
}

export const NO_LINK = <AvalonMissingLink />;

/** Everything a form shows before it has what it edits. */
export function FormMessage(props: { readonly title: string; readonly children: ReactNode }) {
  const navigation = useNavigation();
  return (
    <AvalonWorkFrame title={props.title} onClose={() => navigation.goBack()}>
      {props.children}
    </AvalonWorkFrame>
  );
}

export function FormShell(props: {
  readonly title: string;
  readonly submit: string;
  readonly saving: boolean;
  readonly canSave: boolean;
  readonly guardBack?: boolean;
  readonly problem: string | null;
  readonly onSave: () => void;
  readonly children: ReactNode;
}) {
  const navigation = useNavigation();
  return (
    <AvalonWorkFrame
      form
      showTop={props.problem}
      title={props.title}
      onClose={() => navigation.goBack()}
      {...(props.guardBack === undefined ? {} : { guardBack: props.guardBack })}
      confirm={{
        label: props.submit,
        onPress: props.onSave,
        loading: props.saving,
        disabled: !props.canSave || props.saving,
      }}
    >
      {props.problem === null ? null : <Notice message={props.problem} tone="danger" />}
      {props.children}
    </AvalonWorkFrame>
  );
}
