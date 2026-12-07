import { createContext, useContext } from "react";

/** Whether the main view covers this chat: it stays mounted underneath, but nobody is reading it. */
export const KinChatCovered = createContext(false);

export const useKinChatCovered = () => useContext(KinChatCovered);
