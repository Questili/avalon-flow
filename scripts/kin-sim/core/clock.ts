import * as Effect from "effect/Effect";
import * as Latch from "effect/Latch";

export class SimClock {
  private start: number;
  private elapsed = 0;
  private changed = Latch.makeUnsafe(false);
  private speed = 1;

  private readonly now: () => number;

  constructor(now: () => number = () => performance.now()) {
    this.now = now;
    this.start = now();
  }

  get scale() {
    return this.speed;
  }

  setScale(scale: number) {
    if (!Number.isFinite(scale) || scale < 0)
      throw new Error("Clock scale must be finite and nonnegative");
    const at = this.now();
    this.elapsed = this.read(at);
    this.start = at;
    this.speed = scale;
    this.changed.openUnsafe();
    this.changed = Latch.makeUnsafe(false);
  }

  private read(at = this.now()) {
    return this.elapsed + (at - this.start) * this.speed;
  }

  wait(ms: number): Effect.Effect<void> {
    return Effect.suspend(() => {
      const until = this.read() + ms;
      const wait: Effect.Effect<void> = Effect.suspend(() => {
        const remaining = until - this.read();
        if (remaining <= 0) return Effect.void;
        if (this.speed === 0) return this.changed.await.pipe(Effect.andThen(wait));
        const delay = Math.min(2_147_483_647, Math.max(1, Math.ceil(remaining / this.speed)));
        return this.changed.await.pipe(
          Effect.timeoutOrElse({ duration: delay, orElse: () => Effect.void }),
          Effect.andThen(wait),
        );
      });
      return wait;
    });
  }
}
