import { KeyboardController } from "react-native-keyboard-controller";

/**
 * Android turns down the keyboard a field asks for as it is first drawn, so the cursor lands there
 * without one, and a field that has the cursor already doesn't ask again. Call once the field has
 * the cursor: it asks for whichever field does.
 */
export const avalonKeyboardUp = () => KeyboardController.setFocusTo("current");
