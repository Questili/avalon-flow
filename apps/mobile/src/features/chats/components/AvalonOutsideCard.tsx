import { avalonResolvedAddress, avalonUserInfo } from "@t3tools/shared/avalonOutsideAddress";

import { AppText as Text } from "../../../components/ui/AppText";

/** The address the phone would fetch, as it would read it; the written text when it is none. */
export function avalonOutsideAddress(address: string) {
  return avalonResolvedAddress(address, null)?.href ?? address.trim();
}

/** The whole address, host in bold, so a person sees where it goes and what it carries. */
export function AvalonAddressText(props: { readonly address: string }) {
  const url = avalonResolvedAddress(props.address, null);
  if (url === null || url.host === "") {
    return (
      <Text textRole="caption" selectable className="text-foreground-muted">
        {props.address}
      </Text>
    );
  }
  return (
    <Text textRole="caption" selectable className="text-foreground-muted">
      {`${url.protocol}//${avalonUserInfo(url)}`}
      <Text textRole="caption" className="font-semibold text-foreground">
        {url.host}
      </Text>
      {`${url.pathname}${url.search}${url.hash}`}
    </Text>
  );
}
