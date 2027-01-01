import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { AVALON_JOIN_SETUP } from "@t3tools/client-runtime/avalon/avalonJoin";
import {
  AVALON_PROFILE_COPY,
  AVALON_PROFILE_NAME_MAX,
  avalonPersonSeed,
} from "@t3tools/client-runtime/avalon/avalonProfiles";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { AVALON_OWNER_NAME_UNSET, type AvalonPersonProfile } from "@t3tools/contracts/avalonPeople";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useMessages } from "gt-react-native";
import { useRef, useState, type ComponentRef } from "react";
import { TextInput, View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { ErrorBanner } from "../../../components/ui/ErrorBanner";
import { ListSection } from "../../../components/ui/ListSection";
import { Sheet } from "../../../components/ui/Sheet";
import { useAtomCommand } from "../../../state/use-atom-command";
import { avalonClient } from "../state/avalonClient";
import { pickAvalonPicture } from "../state/avalonPicture";
import { AvalonAvatar } from "./AvalonAvatar";
import { AvalonScrollView } from "./AvalonScrollView";
import { AvalonWorkFieldBox, useAvalonSheetDiscard } from "./AvalonWorkPieces";
import { useAvalonSheetTyping } from "./AvalonSheetTyping";

/**
 * First-join setup sheet: a newly joined teammate confirms their name and adds a photo; an owner
 * nobody has named yet types theirs.
 */
export function AvalonJoinSetupSheet(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly profile: AvalonPersonProfile;
  readonly onDone: () => void;
}) {
  const { environmentId, orgId, profile } = props;
  const m = useMessages();
  const typing = useAvalonSheetTyping();
  const nameField = useRef<ComponentRef<typeof TextInput>>(null);
  const update = useAtomCommand(avalonClient.profileUpdate, { reportFailure: false });
  const [unnamed] = useState(profile.displayName === AVALON_OWNER_NAME_UNSET);
  const [displayName, setDisplayName] = useState(unnamed ? "" : profile.displayName);
  const discard = useAvalonSheetDiscard(
    displayName.trim() !== "" && displayName.trim() !== profile.displayName,
  );
  const [busy, setBusy] = useState<"saving" | "picture" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [pictureDone, setPictureDone] = useState<string | null>(null);

  const changePicture = async () => {
    setBusy("picture");
    setProblem(null);
    try {
      const picture = await pickAvalonPicture(environmentId);
      if (picture !== null) {
        const outcome = await update({
          environmentId,
          input: { orgId, personId: profile.personId, picture },
        });
        if (AsyncResult.isSuccess(outcome)) setPictureDone(AVALON_PROFILE_COPY.pictureSaved);
        else setProblem(AVALON_PROFILE_COPY.pictureFailed);
      }
    } catch {
      setProblem(AVALON_PROFILE_COPY.pictureFailed);
    }
    setBusy(null);
  };

  const save = async () => {
    if (busy !== null) return;
    const trimmed = displayName.trim();
    if (trimmed === "") {
      setProblem(m(AVALON_JOIN_SETUP.nameRequired));
      nameField.current?.focus();
      return;
    }
    if (trimmed === profile.displayName) {
      props.onDone();
      return;
    }
    setBusy("saving");
    setProblem(null);
    const outcome = await update({
      environmentId,
      input: { orgId, personId: profile.personId, displayName: trimmed },
    });
    setBusy(null);
    if (!AsyncResult.isSuccess(outcome)) {
      setProblem(
        avalonFailureText(
          squashAtomCommandFailure(outcome),
          AVALON_PROFILE_COPY.failed,
          undefined,
          m,
        ),
      );
      return;
    }
    props.onDone();
  };

  return (
    <Sheet
      title={m(AVALON_JOIN_SETUP.title)}
      {...discard}
      onClose={props.onDone}
      fullHeight
      dismissDisabled={busy !== null}
    >
      <AvalonScrollView
        {...typing}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{
          paddingHorizontal: 16,
          paddingTop: 12,
          paddingBottom: 28,
          gap: 20,
        }}
      >
        {unnamed ? null : (
          <Text textRole="footnote" className="px-2 text-center text-foreground-muted">
            {m(AVALON_JOIN_SETUP.subtitle)}
          </Text>
        )}
        <View className="items-center gap-3">
          <AvalonAvatar
            avatar={{
              kind: "person",
              seed: avalonPersonSeed(profile.personId),
              name: displayName.trim() || profile.displayName,
            }}
            size="profile"
          />
          <View className="flex-row justify-center">
            <Button
              tone="secondary"
              size="compact"
              icon="photo"
              label={
                profile.pictureId === null
                  ? m(AVALON_JOIN_SETUP.addPhoto)
                  : m(AVALON_JOIN_SETUP.changePhoto)
              }
              loading={busy === "picture"}
              disabled={busy !== null}
              onPress={() => void changePicture()}
            />
          </View>
          {pictureDone === null ? null : (
            <Text
              textRole="caption"
              accessibilityLiveRegion="polite"
              className="text-foreground-muted"
            >
              {pictureDone}
            </Text>
          )}
        </View>
        {problem === null ? null : <ErrorBanner message={problem} />}
        <ListSection>
          <AvalonWorkFieldBox label={m(AVALON_JOIN_SETUP.nameLabel)} input={nameField}>
            <TextInput
              ref={nameField}
              accessibilityLabel={m(AVALON_JOIN_SETUP.nameLabel)}
              value={displayName}
              placeholder={m(AVALON_JOIN_SETUP.namePlaceholder)}
              placeholderTextColorClassName="accent-placeholder"
              editable={busy === null}
              maxLength={AVALON_PROFILE_NAME_MAX}
              autoCapitalize="words"
              returnKeyType="done"
              onChangeText={(value) => {
                setDisplayName(value);
                setProblem(null);
              }}
              onSubmitEditing={() => void save()}
              textAlignVertical="center"
              className="min-h-8 font-sans text-base text-foreground"
            />
          </AvalonWorkFieldBox>
        </ListSection>
        <View className="gap-2 pt-1">
          <Button
            tone="primary"
            fullWidth
            label={m(AVALON_JOIN_SETUP.continue)}
            loading={busy === "saving"}
            disabled={busy !== null || displayName.trim() === ""}
            onPress={() => void save()}
          />
        </View>
      </AvalonScrollView>
    </Sheet>
  );
}
