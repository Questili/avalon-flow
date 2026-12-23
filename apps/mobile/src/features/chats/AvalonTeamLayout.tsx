import { HOME_COPY } from "@t3tools/client-runtime/avalon/avalonSpaceHome";
import { StackActions, useNavigation } from "@react-navigation/native";
import { AVALON_DEAL_STAGES } from "@t3tools/client-runtime/avalon/avalonDeals";
import { AVALON_SPACE_COPY as copy } from "@t3tools/client-runtime/avalon/avalonSpace";
import { TEAM_FIELDS_COPY as fieldsCopy } from "@t3tools/client-runtime/avalon/react/avalonTeamFields";
import {
  type ArchiveReceipt,
  avalonTeamLayoutCreates,
  useTeamLayout,
} from "@t3tools/client-runtime/avalon/react/avalonTeamLayout";
import { uuidv4 } from "../../lib/uuid";
import { Pressable, View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { Chip } from "../../components/ui/Chip";
import { AvalonWorkFrame, AvalonWorkTextField } from "./components/AvalonWorkPieces";
import type { AvalonSpaceKit } from "./state/avalonSpaceKit";
import { avalonListsOf, useAvalonLists } from "./state/useAvalonMoney";
import { useAvalonShell } from "./state/useAvalonShell";

export function AvalonTeamLayout({
  kit,
  close,
}: {
  kit: AvalonSpaceKit;
  close: (archived?: ArchiveReceipt) => void;
}) {
  const { view, send, m } = kit;
  const navigation = useNavigation();
  const shell = useAvalonShell(kit.target.environmentId);
  const lists = useAvalonLists(kit.target, { enabled: avalonTeamLayoutCreates(view) });
  const finish = (space?: string, archived?: ArchiveReceipt) => {
    close(archived);
    if (space) navigation.dispatch(StackActions.push("AvalonSpace", { ...kit.target, space }));
  };
  const edit = useTeamLayout(view, send.shape, finish, m, uuidv4, avalonListsOf(lists), shell);
  const dialog = edit.dialog;
  if (dialog)
    return (
      <AvalonWorkFrame form title={dialog.title} onBack={dialog.cancel}>
        {dialog.hint && <Text className="text-foreground-muted">{dialog.hint}</Text>}
        {dialog.sources && (
          <LayoutOptions
            title={dialog.sources.label}
            options={dialog.sources.options}
            disabled={edit.busy}
          />
        )}
        {dialog.input && (
          <AvalonWorkTextField
            label={dialog.input.label}
            value={dialog.input.value}
            disabled={edit.busy}
            onChangeText={dialog.input.change}
            maxLength={60}
          />
        )}
        {edit.problem && (
          <Text accessibilityRole="alert" className="text-danger-foreground">
            {edit.problem}
          </Text>
        )}
        <ListActionRow
          tone={!dialog.input && !view.privateArchived ? "danger" : "accent"}
          disabled={!dialog.valid}
          loading={edit.busy}
          label={dialog.submit}
          onPress={dialog.save}
        />
        <ListActionRow label={m(copy.cancel)} disabled={edit.busy} onPress={dialog.cancel} />
      </AvalonWorkFrame>
    );
  const form = edit.fields?.form;
  if (form) {
    return (
      <AvalonWorkFrame
        key="field"
        form
        title={form.title}
        guardBack
        onBack={() => {
          if (!edit.busy) form.cancel();
        }}
        showTop={edit.problem}
      >
        {edit.problem && (
          <Text accessibilityRole="alert" className="text-danger-foreground">
            {edit.problem}
          </Text>
        )}
        <Text className="text-foreground-muted">{form.hint}</Text>
        {form.lists ? (
          <LayoutOptions title={m(fieldsCopy.list)} options={form.lists} disabled={edit.busy} />
        ) : (
          <Text>
            {form.list}
            {form.target && <> · {form.target}</>}
          </Text>
        )}
        {form.name && (
          <AvalonWorkTextField
            label={m(fieldsCopy.name)}
            value={form.name.value}
            onChangeText={form.name.change}
            disabled={edit.busy}
            maxLength={60}
          />
        )}
        {form.kinds && (
          <LayoutOptions title={m(fieldsCopy.type)} options={form.kinds} disabled={edit.busy} />
        )}
        {form.choices && (
          <AvalonWorkTextField
            multiline
            label={m(fieldsCopy.choices)}
            value={form.choices.value}
            onChangeText={form.choices.change}
            disabled={edit.busy}
          />
        )}
        {form.step && <Text className="text-foreground-muted">{m(fieldsCopy.step)}</Text>}
        {form.issue && (
          <Text accessibilityLiveRegion="polite" className="text-foreground-muted">
            {form.issue}
          </Text>
        )}
        <ListActionRow
          tone="accent"
          disabled={!form.valid}
          loading={edit.busy}
          label={form.title}
          onPress={form.submit}
        />
        <ListActionRow disabled={edit.busy} label={m(copy.cancel)} onPress={form.cancel} />
      </AvalonWorkFrame>
    );
  }
  return (
    <AvalonWorkFrame form title={m(copy.teamLayout)} onBack={() => close()} showTop={edit.problem}>
      {edit.problem ? (
        <Text accessibilityRole="alert" className="text-danger-foreground">
          {edit.problem}
        </Text>
      ) : null}
      <Text className="text-foreground-muted">
        {m(view.from === "mine" ? copy.personalHint : copy.teamHint)}
      </Text>
      {edit.parts.length > 0 && (
        <View className="gap-1">
          <Text>{m(HOME_COPY.sections)}</Text>
          {edit.parts.map((part) => (
            <ListActionRow
              key={part.id}
              disabled={edit.busy}
              label={m(part.shown ? HOME_COPY.remove : HOME_COPY.add) + " " + part.label}
              onPress={part.run}
            />
          ))}
        </View>
      )}
      {edit.blocks.map((block) => (
        <LayoutOptions
          key={block.id}
          title={block.title}
          options={block.modes}
          disabled={edit.busy}
        />
      ))}
      {edit.changed ? (
        <ListActionRow disabled={edit.busy} label={m(copy.teamSave)} onPress={edit.save} />
      ) : null}
      {edit.canUndo && !edit.changed ? (
        <ListActionRow disabled={edit.busy} label={m(copy.undoTeam)} onPress={edit.undo} />
      ) : null}
      {edit.fields && (
        <View className="gap-3">
          <View className="gap-1">
            <Text>{m(fieldsCopy.heading)}</Text>
            <ListActionRow
              tone="accent"
              disabled={edit.busy}
              label={m(fieldsCopy.add)}
              onPress={edit.fields.add}
            />
          </View>
          {edit.fields.items.map((item) => (
            <View key={item.name} className="gap-2">
              <View>
                <Text>{item.label}</Text>
                <Text textRole="footnote" className="text-foreground-muted">
                  {item.detail}
                </Text>
              </View>
              <View className="gap-1">
                {!item.retired && (
                  <ListActionRow
                    tone="accent"
                    disabled={edit.busy}
                    label={m(fieldsCopy.rename)}
                    accessibilityLabel={m(fieldsCopy.rename) + ": " + item.label}
                    onPress={item.rename}
                  />
                )}
                <ListActionRow
                  tone="accent"
                  disabled={edit.busy}
                  label={m(item.retired ? fieldsCopy.restore : fieldsCopy.retire)}
                  accessibilityLabel={
                    m(item.retired ? fieldsCopy.restore : fieldsCopy.retire) + ": " + item.label
                  }
                  onPress={item.toggle}
                />
              </View>
            </View>
          ))}
        </View>
      )}
      {edit.editors.length > 0 && !edit.changed ? (
        <View className="gap-2">
          <Text>{m(copy.editors)}</Text>
          <Text className="text-foreground-muted">{m(copy.editorHint)}</Text>
          {edit.editors.map((one) => (
            <View key={one.personId} className="gap-1">
              <ListActionRow
                disabled={edit.busy}
                tone={one.confirm ? "accent" : "default"}
                detail={one.name}
                label={
                  one.confirm
                    ? m(copy.confirmEditor)
                    : m(one.grant ? copy.addEditor : copy.removeEditor)
                }
                accessibilityLabel={
                  one.name +
                  ": " +
                  m(one.grant ? copy.addEditor : copy.removeEditor) +
                  (one.confirm ? " · " + m(copy.confirmEditor) : "")
                }
                onPress={one.choose}
              />
            </View>
          ))}
        </View>
      ) : null}
      {view.space === "prospects" && !edit.changed && (
        <ListActionRow
          label={AVALON_DEAL_STAGES.stages}
          disabled={edit.busy}
          onPress={() => navigation.navigate("AvalonDealStages", kit.target)}
        />
      )}
      {edit.manage.map((item) => (
        <ListActionRow
          key={item.label}
          label={item.label}
          disabled={edit.busy}
          onPress={item.run}
        />
      ))}
      <ListActionRow label={m(copy.cancel)} disabled={edit.busy} onPress={() => close()} />
    </AvalonWorkFrame>
  );
}

function LayoutOptions({
  title,
  options,
  disabled,
}: {
  title: string;
  options: ReadonlyArray<{ label: string; selected: boolean; choose: () => void }>;
  disabled: boolean;
}) {
  return (
    <View className="gap-2">
      <Text>{title}</Text>
      <View className="flex-row flex-wrap gap-2">
        {options.map((option) => (
          <Pressable
            key={option.label}
            accessibilityRole="button"
            accessibilityLabel={title + ": " + option.label}
            accessibilityState={{ selected: option.selected, disabled }}
            disabled={disabled}
            className="min-h-[48px] min-w-[48px] justify-center active:opacity-70"
            onPress={option.choose}
          >
            <Chip label={option.label} selected={option.selected} wrap />
          </Pressable>
        ))}
      </View>
    </View>
  );
}
