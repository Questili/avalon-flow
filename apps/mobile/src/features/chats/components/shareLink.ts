import { Share } from "react-native";

/** Hands a link to the phone's share sheet. Closing that without sending is not a failure. */
export const shareLink = (url: string) => Share.share({ message: url }).catch(() => undefined);
