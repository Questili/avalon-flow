import { createContext } from "react";
import { vi } from "vite-plus/test";

// @react-navigation/elements' ESM build imports a .png Node can't load, and useBarInset also
// pulls native packages that load the real react-native past a test's own mock. Every phone test
// gets both stubbed here (vite.config.ts setupFiles); a test needing real insets mocks its own.
vi.mock("@react-navigation/elements", () => ({
  HeaderHeightContext: createContext<number | undefined>(undefined),
}));
vi.mock("../components/ui/useBarInset", () => ({
  useBarInset: () => 0,
  useBarOverlap: () => 0,
  useContentTopInset: () => 0,
  useContentBottomInset: () => 0,
  useSearchToolbarInset: () => 0,
  useSheetContentBottomInset: () => 0,
  useUnadjustedBottomInset: () => 0,
}));
