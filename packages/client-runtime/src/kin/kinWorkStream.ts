/** A change number paired with its stream epoch so readers never compare numbers across a reset. */
export interface KinWorkMark {
  readonly seq: number;
  readonly epoch: number;
}

/** Either a bare sequence number (non-stream callers) or a stream-epoch-tagged mark. */
export type KinWorkChange = number | KinWorkMark;

export const kinWorkChangeSeq = (change: KinWorkChange): number =>
  typeof change === "number" ? change : change.seq;

export const kinWorkChangeEpoch = (change: KinWorkChange): number | null =>
  typeof change === "number" ? null : change.epoch;
