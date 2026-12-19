import { KIN_SPACE_COPY } from "@t3tools/client-runtime/kin/kinSpace";
import type {
  KinRegisterCommands,
  kinSpaceRecordExtras,
} from "@t3tools/client-runtime/kin/kinSpaceRecordActions";
import { KIN_UI_COPY } from "@t3tools/client-runtime/kin/kinUiRuntime";
import { useKinRegisterAction } from "@t3tools/client-runtime/kin/react/kinRegisterAction";
import { Pressable, View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { KinChangeReview } from "./KinChangeReview";
import { KinSpaceInlineList } from "./KinSpaceInline";
import { kinHookApp } from "./state/kinHookApp";
import type { KinSpaceKit } from "./state/kinSpaceKit";

type RecordKit = Pick<KinSpaceKit, "openKey" | "link" | "view" | "text" | "m">;

function RegisterActions({ kit, commands }: { kit: RecordKit; commands: KinRegisterCommands }) {
  const state = useKinRegisterAction(kinHookApp, kit, commands);
  if (!state) return null;
  return (
    <View className="gap-2 px-4 py-3">
      {commands.actions.map(({ id, label }) => (
        <Button
          fullWidth
          tone="outline"
          key={id}
          label={label}
          disabled={state.busy || state.saved}
          onPress={() => void state.propose(id)}
        />
      ))}
      {state.busy || state.saved ? (
        <Text accessibilityLiveRegion="polite">
          {kit.m(state.saved ? KIN_UI_COPY.saved : KIN_UI_COPY.loading)}
        </Text>
      ) : null}
      {state.problem ? (
        <Text accessibilityRole="alert" className="text-danger-foreground">
          {state.problem}
        </Text>
      ) : null}
      {state.review && <KinChangeReview {...state.review} />}
    </View>
  );
}

export default function KinRecordExtras({
  kit,
  tables,
  commands,
}: ReturnType<typeof kinSpaceRecordExtras> & { kit: RecordKit }) {
  return (
    <>
      {commands && <RegisterActions key={commands.scope} kit={kit} commands={commands} />}
      {tables.map(({ list, via, label, fields, rows, total }) => (
        <View key={JSON.stringify([kit.openKey, list, via])} className="gap-2 px-4 py-3">
          <Text accessibilityRole="header" textRole="headline">
            {label} · {total > rows.length ? rows.length + " / " : ""}
            {total}
          </Text>
          <KinSpaceInlineList
            data={rows}
            keyExtractor={(row) => row.key}
            ListEmptyComponent={
              <Text className="text-foreground-muted">{kit.m(KIN_SPACE_COPY.nothing)}</Text>
            }
            renderItem={({ item }) => {
              const open = kit.link?.(list, item.key);
              const content = fields.map((field) => (
                <View key={field.name} className="grow basis-32">
                  <Text textRole="footnote" className="text-foreground-muted">
                    {field.label}
                  </Text>
                  <Text>{kit.text(field, item.values[field.name]) ?? "–"}</Text>
                </View>
              ));
              return (
                <Pressable
                  accessibilityRole={open ? "button" : undefined}
                  disabled={!open}
                  onPress={open}
                  className="min-h-11 flex-row flex-wrap gap-2 border-t border-border py-3 active:opacity-70"
                >
                  {content}
                </Pressable>
              );
            }}
          />
        </View>
      ))}
    </>
  );
}
