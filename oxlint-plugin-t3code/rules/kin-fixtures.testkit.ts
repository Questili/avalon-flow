// @effect-diagnostics nodeBuiltinImport:off -- launches the actual Oxlint CLI against isolated fixtures.
import { assert, it } from "@effect/vitest";
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeProcess from "node:process";

interface Fixture {
  readonly name: string;
  readonly source: string;
  readonly invalid: boolean;
  readonly assertion?: (output: string) => void;
}

interface Diagnostic {
  readonly code: string;
  readonly filename: string;
  readonly severity: string;
}

const repo = NodePath.resolve(import.meta.dirname, "../..");
const require = NodeModule.createRequire(import.meta.url);
const packagePath = NodeModule.createRequire(require.resolve("vite-plus/package.json")).resolve(
  "oxlint/package.json",
);
const oxlint = NodePath.join(NodePath.dirname(packagePath), "bin", "oxlint");

export function kinRuleFixtures(
  rule: string,
  options: { readonly filename?: string; readonly ruleOptions?: ReadonlyArray<unknown> } = {},
) {
  const fixtures: Fixture[] = [];
  const [plugin, name] = rule.split("/");
  const key = `${plugin}(${name})`;
  return {
    valid(name: string, source: string) {
      fixtures.push({ name, source, invalid: false });
    },
    invalid(name: string, source: string, assertion?: (output: string) => void) {
      fixtures.push({ name, source, invalid: true, ...(assertion ? { assertion } : {}) });
    },
    check(label = "checks each isolated fixture") {
      it(`${rule}: ${label}`, () => {
        assert.isNotEmpty(fixtures);
        const base = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "kin-oxlint-"));
        try {
          const config = NodePath.join(base, "oxlint.json");
          NodeFS.writeFileSync(
            config,
            JSON.stringify({
              jsPlugins: [
                { name: "t3code", specifier: NodePath.join(repo, "oxlint-plugin-t3code/index.ts") },
              ],
              rules: { [rule]: ["error", ...(options.ruleOptions ?? [])] },
            }),
          );
          const pathOf = (index: number) =>
            NodePath.normalize(
              NodePath.join(base, String(index), options.filename ?? "fixture.ts"),
            );
          const files = fixtures.map(({ source }, index) => {
            const file = pathOf(index);
            NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true });
            NodeFS.writeFileSync(file, source);
            return file;
          });
          const output = NodeChildProcess.spawnSync(
            NodeProcess.execPath,
            [oxlint, "--config", config, "--format", "json", ...files],
            { cwd: base, encoding: "utf8" },
          );
          assert.isUndefined(output.error);
          assert.isNull(output.signal);
          assert.strictEqual(
            output.status,
            fixtures.some((fixture) => fixture.invalid) ? 1 : 0,
            `${output.stdout}\n${output.stderr}`,
          );
          const result = JSON.parse(output.stdout) as {
            readonly diagnostics: ReadonlyArray<Diagnostic>;
            readonly number_of_files: number;
          };
          assert.strictEqual(result.number_of_files, files.length);
          const byFile = new Map(files.map((file) => [file, [] as Diagnostic[]]));
          for (const diagnostic of result.diagnostics) {
            const own = byFile.get(NodePath.resolve(base, diagnostic.filename));
            assert.isDefined(own, diagnostic.filename);
            if (diagnostic.code === key) {
              assert.strictEqual(diagnostic.severity, "error");
              own?.push(diagnostic);
            } else {
              assert.notStrictEqual(diagnostic.severity, "error", JSON.stringify(diagnostic));
            }
          }
          for (const [index, fixture] of fixtures.entries()) {
            const diagnostics = byFile.get(files[index]!)!;
            if (fixture.invalid) {
              assert.isNotEmpty(diagnostics, fixture.name);
              fixture.assertion?.(JSON.stringify(diagnostics));
            } else {
              assert.isEmpty(diagnostics, fixture.name);
            }
          }
        } finally {
          NodeFS.rmSync(base, { recursive: true, force: true });
        }
      });
    },
  };
}
