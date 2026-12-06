import type { SimScenario } from "../../types.ts";

export function nativeOnly(scene: SimScenario, reach: string): SimScenario {
  if (!scene.covers.every((id) => id.startsWith("phone."))) {
    throw new Error(`${scene.id} is native only but claims a non-phone state`);
  }
  return { ...scene, open: { phone: `${scene.open.phone} → ${reach}` } };
}
