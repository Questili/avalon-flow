import { qrCodePath } from "@t3tools/client-runtime/qr-code-path";
import { View } from "react-native";
import Svg, { Path } from "react-native-svg";

/** A QR code, always dark on light so any camera reads it, in either theme. */
export function AvalonQrCode(props: { readonly value: string; readonly size: number }) {
  const { path, size } = qrCodePath(props.value, "M", 2);
  return (
    <View className="self-center overflow-hidden rounded-xl bg-white">
      <Svg width={props.size} height={props.size} viewBox={`0 0 ${size} ${size}`}>
        <Path d={path} fill="#000" />
      </Svg>
    </View>
  );
}
