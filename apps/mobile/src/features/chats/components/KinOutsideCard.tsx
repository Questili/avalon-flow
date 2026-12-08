import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import { kinLoadsFromOutside, kinResolvedAddress } from "@t3tools/shared/kinOutsideAddress";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";

/**
 * Whether a picture or video at this address waits for a tap: it loads from outside the app, and
 * isn't a pull request's own media that the host fetches.
 */
export function kinWaitsForTap(address: string, viaHost: boolean) {
  return (
    kinLoadsFromOutside(address, null) &&
    !(viaHost && sourceControlClients.mediaUrl(address) !== null)
  );
}

/** The address the phone would fetch, as it would read it; the written text when it is none. */
export function kinOutsideAddress(address: string) {
  return kinResolvedAddress(address, null)?.href ?? address.trim();
}

function hostOf(address: string) {
  return kinResolvedAddress(address, null)?.host || address;
}

/** The whole address, host in bold, so a person sees where it goes and what it carries. */
export function KinAddressText(props: { readonly address: string }) {
  const url = kinResolvedAddress(props.address, null);
  if (url === null || url.host === "") {
    return (
      <Text textRole="caption" selectable className="text-foreground-muted">
        {props.address}
      </Text>
    );
  }
  return (
    <Text textRole="caption" selectable className="text-foreground-muted">
      {`${url.protocol}//`}
      <Text textRole="caption" className="font-semibold text-foreground">
        {url.host}
      </Text>
      {`${url.pathname}${url.search}${url.hash}`}
    </Text>
  );
}

/** Outside media before a tap: its words, the whole address, and nothing fetched. */
export function KinOutsideCard(props: {
  readonly address: string;
  readonly label: string;
  readonly video?: boolean;
  readonly onLoad: () => void;
}) {
  const gt = useGT();
  const host = hostOf(props.address);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityHint={gt`Loads it from ${{ host }}`}
      onPress={props.onLoad}
      className="flex-row items-center gap-3 self-stretch rounded-[10px] bg-md-code-bg px-3 py-2.5"
    >
      <SymbolView
        name={props.video ? "play" : "photo"}
        size={16}
        tintColorClassName="accent-icon-subtle"
      />
      <View className="min-w-0 flex-1 gap-0.5">
        <Text textRole="footnote" numberOfLines={3} className="text-foreground">
          {props.label}
        </Text>
        <Text textRole="caption" numberOfLines={2} className="text-foreground-muted">
          {gt`Tap to load from ${{ host }}`}
        </Text>
        <KinAddressText address={kinOutsideAddress(props.address)} />
      </View>
    </Pressable>
  );
}

/**
 * A pull request's lifted picture or video waits as a card when it is from outside; null once
 * tapped, or when it is the pull request's own media and the host fetches it (`viaHost`).
 */
export function useKinOutsideCard(
  address: string,
  caption: string | undefined,
  video: boolean,
  viaHost: boolean,
) {
  const gt = useGT();
  const [loaded, setLoaded] = useState(false);
  if (loaded || !kinWaitsForTap(address, viaHost)) return null;
  const name = caption?.trim();
  const label = video
    ? name
      ? gt`Video: ${{ name }}`
      : gt`Video`
    : name
      ? gt`Image: ${{ alt: name }}`
      : gt`Image`;
  return (
    <KinOutsideCard address={address} label={label} video={video} onLoad={() => setLoaded(true)} />
  );
}
