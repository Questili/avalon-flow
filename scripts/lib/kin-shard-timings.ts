export function executedFileSeconds(log: string) {
  const executed = new Set<string>();
  const seconds = new Map<string, number>();
  const finished: string[] = [];
  let auditing = false;
  for (const rawLine of log.split("\n")) {
    const line = rawLine
      .replace(/^\uFEFF?\d{4}-\d\d-\d\dT\S+Z /, "")
      .replaceAll(/\u001b\[[0-9;]*m/g, "");
    if (/^Cached tests: \d+ files, \d+ per task, concurrency \d+/.test(line)) {
      executed.clear();
      finished.length = 0;
      auditing = false;
      continue;
    }
    if (line.startsWith("Verifying cached result without cache:")) auditing = true;
    if (auditing) continue;
    const task = /\bvp test run '([^']+)' (◉|○|⊘) /.exec(line);
    if (task) {
      if (task[2] !== "◉") executed.add(task[1]!);
      continue;
    }
    // File results precede their Duration; command headers can be interleaved.
    const file = /^\s*[✓×❯↓] (.+?) \(\d+ tests?\b/.exec(line);
    if (file) {
      finished.push(file[1]!);
      continue;
    }
    const duration = /^\s*Duration\s+(\d+(?:\.\d+)?)(ms|s)\s+\(/.exec(line);
    if (!duration) continue;
    const key = finished.shift();
    if (key && executed.delete(key))
      seconds.set(key, Number(duration[1]) / (duration[2] === "ms" ? 1000 : 1));
  }
  return seconds;
}

/**
 * Each test file's median sample. With `kept`, a file the logs never ran keeps its recorded
 * weight; a file with neither is listed in `missing`.
 */
export function shardWeights(
  keys: Iterable<string>,
  samples: ReadonlyMap<string, ReadonlyArray<number>>,
  kept?: Readonly<Record<string, number>>,
) {
  const weights: Record<string, number> = {};
  const missing: string[] = [];
  let fromLogs = 0;
  let fromKept = 0;
  for (const key of [...keys].sort()) {
    const values = samples.get(key)?.toSorted((a, b) => a - b) ?? [];
    const recorded = kept?.[key];
    if (values.length > 0) {
      const median =
        (values[Math.floor((values.length - 1) / 2)]! + values[Math.floor(values.length / 2)]!) / 2;
      weights[key] = Number(median.toFixed(3));
      fromLogs++;
    } else if (recorded !== undefined) {
      weights[key] = recorded;
      fromKept++;
    } else missing.push(key);
  }
  return { weights, fromLogs, fromKept, missing };
}
