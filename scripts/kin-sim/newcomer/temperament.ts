import type { SurfaceName } from "./protocol.ts";

export const temperaments = ["calm", "hurried", "distracted"] as const;

export interface Temperament {
  readonly temperament: (typeof temperaments)[number];
  readonly glance: boolean;
  readonly announceWaits: number;
  readonly jobClock: number;
  readonly jobActions: number;
  readonly recentScreens: number;
}

type Options = Pick<Temperament, "temperament"> & Partial<Omit<Temperament, "temperament">>;

export function resolveTemperament(options: Options, surface: SurfaceName = "web"): Temperament {
  return {
    temperament: options.temperament,
    glance: options.glance ?? options.temperament === "distracted",
    announceWaits:
      options.announceWaits ??
      (options.temperament === "hurried" ? (surface === "phone" ? 8_000 : 3_000) : 0),
    jobClock: options.jobClock ?? 0,
    jobActions: options.jobActions ?? 0,
    recentScreens: options.recentScreens ?? (options.temperament === "distracted" ? 3 : 0),
  };
}
