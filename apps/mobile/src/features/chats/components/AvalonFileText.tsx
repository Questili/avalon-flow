import { AVALON_FILES } from "@t3tools/client-runtime/avalon/avalonFiles";
import {
  avalonDocMarkdown,
  avalonFileMarkdown,
  avalonLinkToOpen,
} from "@t3tools/client-runtime/avalon/avalonChatFeed";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useMessages } from "gt-react-native";
import { useEffect, useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { SelectableMarkdownText } from "../../../native/SelectableMarkdownText";
import { useOpenPullRequest } from "../../../native/useOpenPullRequest";
import { useMarkdownPreviewStyles } from "../../files/FileMarkdownPreview";
import { avalonFileTextOf } from "../state/avalonFileText";
import { useAvalonRetry } from "../state/useAvalonReconnect";
import { AvalonLoadFailed } from "./AvalonLoadFailed";
import { AvalonWorkLoading } from "./AvalonWorkPieces";

/**
 * A text file's words on its own page: Markdown drawn as a doc is, other text as written. Nothing
 * leaves the app for a file it can show.
 */
export function AvalonFileText(props: FileText) {
  const [attempt, setAttempt] = useState(0);
  const { retry, reconnecting } = useAvalonRetry(props.environmentId);
  return (
    <AvalonFileTextRead
      key={JSON.stringify([props.environmentId, props.url, attempt])}
      {...props}
      retrying={reconnecting}
      onRetry={() => retry(() => setAttempt((one) => one + 1))}
    />
  );
}

type FileText = {
  readonly environmentId: EnvironmentId;
  readonly url: string;
  readonly name: string;
  readonly reads: "markdown" | "text";
};

function AvalonFileTextRead(
  props: FileText & { readonly onRetry: () => void; readonly retrying: boolean },
) {
  const m = useMessages();
  const styles = useMarkdownPreviewStyles();
  const openLink = useOpenPullRequest();
  const [text, setText] = useState<string | null>();
  const { environmentId, url } = props;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches the file's bytes into this phone's cache while the page shows it
  useEffect(() => {
    const controller = new AbortController();
    void avalonFileTextOf(environmentId, url, controller.signal).then((read) => {
      if (!controller.signal.aborted) setText(read);
    });
    return () => controller.abort();
  }, [environmentId, url]);
  if (text === undefined) return <AvalonWorkLoading label={props.name} />;
  if (text === null)
    return (
      <AvalonLoadFailed
        title={m(AVALON_FILES.openFailed)}
        cause={null}
        onRetry={props.onRetry}
        retrying={props.retrying}
      />
    );
  return (
    <View className="rounded-2xl bg-grouped-card p-4">
      {props.reads === "markdown" ? (
        <SelectableMarkdownText
          markdown={avalonDocMarkdown(
            avalonFileMarkdown(text, (alt) => m(AVALON_FILES.pictureLeft(alt))),
          )}
          textStyle={styles.nativeTextStyle}
          inlineWebLinks
          onLinkPress={(href) => {
            const link = avalonLinkToOpen(href);
            if (link !== null) void openLink(link);
          }}
        />
      ) : (
        <Text textRole="body" selectable className="text-foreground">
          {text.trimEnd()}
        </Text>
      )}
    </View>
  );
}
