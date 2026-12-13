/**
 * Guards the lazy-loading contract for the pi extension:
 * 1. `pi/generated/rex-tool-manifest.ts` matches `rexToolOperations` (not stale).
 * 2. The static import graph of `pi/index.ts` never reaches `src/` or `effect`.
 * 3. `LazyRexToolRuntime` retries dynamic imports after a failure instead of caching the error.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { describe, expect, test } from "vite-plus/test";
import {
  REX_TOOL_MANIFEST_PATH,
  buildRexToolManifest,
  renderRexToolManifest,
} from "../../scripts/generate-rex-tool-manifest.ts";
import { LazyRexToolRuntime } from "../index.ts";

const REPO_ROOT = resolve(import.meta.dirname, "../..");
const PI_ENTRY = join(REPO_ROOT, "pi", "index.ts");
const SRC_DIR = join(REPO_ROOT, "src");

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
}

function allTypeSpecifiers(braced: string): boolean {
  const parts = braced
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  return parts.length > 0 && parts.every((part) => /^type\s+/.test(part));
}

function extractStaticRuntimeImports(source: string): string[] {
  const clean = stripComments(source);
  const specifiers: string[] = [];

  const fromPattern = /(?:^|;)\s*(?:import|export)\s+([\s\S]*?)\s+from\s*["']([^"']+)["']/gm;
  for (const match of clean.matchAll(fromPattern)) {
    const clause = (match[1] ?? "").trim();
    const specifier = match[2];
    if (specifier === undefined) continue;
    if (/^type\b/.test(clause)) continue;
    const bracedOnly = /^\{([\s\S]*)\}$/.exec(clause);
    if (bracedOnly?.[1] !== undefined && allTypeSpecifiers(bracedOnly[1])) continue;
    specifiers.push(specifier);
  }

  const sideEffectPattern = /(?:^|;)\s*import\s*["']([^"']+)["']/gm;
  for (const match of clean.matchAll(sideEffectPattern)) {
    const specifier = match[1];
    if (specifier !== undefined) specifiers.push(specifier);
  }

  return specifiers;
}

function resolveLocalModule(fromFile: string, specifier: string): string | undefined {
  const base = resolve(dirname(fromFile), specifier);
  const candidates = [base, `${base}.ts`, `${base}.mts`, join(base, "index.ts")];
  for (const candidate of candidates) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return undefined;
}

function collectStaticImportViolations(entryFile: string): string[] {
  const visited = new Set<string>();
  const queue = [entryFile];
  const violations: string[] = [];

  while (queue.length > 0) {
    const current = queue.shift();
    if (current === undefined || visited.has(current)) continue;
    visited.add(current);

    const source = readFileSync(current, "utf8");
    for (const specifier of extractStaticRuntimeImports(source)) {
      if (specifier === "effect" || specifier.startsWith("effect/")) {
        violations.push(`${current} -> ${specifier}`);
        continue;
      }
      if (!specifier.startsWith(".")) continue;
      const target = resolveLocalModule(current, specifier);
      if (target === undefined) continue;
      if (target === SRC_DIR || target.startsWith(`${SRC_DIR}${sep}`)) {
        violations.push(`${current} -> ${target}`);
        continue;
      }
      if (!visited.has(target)) queue.push(target);
    }
  }

  return violations;
}

describe("rex tool manifest and lazy loading", () => {
  test("generated manifest matches rexToolOperations", () => {
    const actual = readFileSync(REX_TOOL_MANIFEST_PATH, "utf8");
    const expected = renderRexToolManifest(buildRexToolManifest());
    expect(actual).toBe(expected);
  });

  test("pi/index.ts static import graph does not reach src/ or effect", () => {
    expect(collectStaticImportViolations(PI_ENTRY)).toEqual([]);
  });

  test("LazyRexToolRuntime retries dynamic import after a failure", async () => {
    let attempts = 0;
    const runtime = new LazyRexToolRuntime(undefined, async () => {
      attempts += 1;
      if (attempts === 1) throw new Error("transient load failure");
      return import("../rex-tool-execution.ts");
    });

    await expect(runtime.callOperation("unknown_op", {}, undefined)).rejects.toThrow(
      "transient load failure",
    );

    await expect(runtime.callOperation("unknown_op", {}, undefined)).rejects.toThrow(
      "UnknownTool: Unknown Rex tool: unknown_op",
    );

    expect(attempts).toBe(2);
    await runtime.dispose();
  });
});
