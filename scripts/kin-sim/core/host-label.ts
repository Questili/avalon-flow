export const DEFAULT_SIM_HOST_LABEL = "Ambermill Studio test host";

export const simulatorHostLabel = (override: string | undefined) =>
  override?.trim() || DEFAULT_SIM_HOST_LABEL;

export function requireCaptureHostLabel(label: unknown): string {
  if (typeof label !== "string" || label.trim() === "")
    throw new Error(
      "Capture needs a running kin-sim host with a label recorded at launch; stop it and run kin-sim up",
    );
  return label.trim();
}
