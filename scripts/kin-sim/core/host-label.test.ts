import { expect, it } from "vite-plus/test";
import {
  DEFAULT_SIM_HOST_LABEL,
  requireCaptureHostLabel,
  simulatorHostLabel,
} from "./host-label.ts";

it("gives the simulator an invented label unless a nonblank override is supplied", () => {
  expect(simulatorHostLabel(undefined)).toBe(DEFAULT_SIM_HOST_LABEL);
  expect(simulatorHostLabel(" ")).toBe(DEFAULT_SIM_HOST_LABEL);
  expect(simulatorHostLabel("  Demo host  ")).toBe("Demo host");
});

it("rejects capture unless the running host recorded an override at launch", () => {
  expect(() => requireCaptureHostLabel(undefined)).toThrow("recorded at launch");
  expect(() => requireCaptureHostLabel(" ")).toThrow("recorded at launch");
  expect(requireCaptureHostLabel(DEFAULT_SIM_HOST_LABEL)).toBe(DEFAULT_SIM_HOST_LABEL);
});
