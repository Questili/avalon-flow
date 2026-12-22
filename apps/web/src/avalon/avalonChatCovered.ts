import { createContext, useContext } from "react";

/** Whether the main view covers this chat: it stays mounted underneath, but nobody is reading it. */
export const AvalonChatCovered = createContext(false);

export const useAvalonChatCovered = () => useContext(AvalonChatCovered);
