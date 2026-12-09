#!/usr/bin/env node
// @effect-diagnostics nodeBuiltinImport:off globalConsole:off
import { checkKinManifest } from "./kin-manifest.ts";

const result = checkKinManifest();

if (result.problems.length > 0) {
  console.error("Kin eval manifest check failed:");
  for (const problem of result.problems) {
    console.error(`- ${problem}`);
  }
  process.exit(1);
}

console.log(
  `Kin eval manifest OK: ${result.activeFiles.length} active case files (${result.totalCases} cases), ${result.excludedFiles.length} excluded, ${result.documentedFiles.length} documented in evals/README.md.`,
);
