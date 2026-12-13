/**
 * Execution side of the Rex codemode tools, dynamically imported by `pi/index.ts` on the first
 * tool call so pi startup never loads the SDK or Effect.
 */
import type { AgentToolResult } from "@earendil-works/pi-coding-agent";
import type { Effect, Layer } from "effect";
import { type RexSdk, rexSdkLayerFromOptions } from "../src/index.ts";
import { rexToolOperations } from "./rex-tool-operations.ts";
import {
  makeRexToolProgram,
  RexToolError,
  RexToolRuntime,
  toRexToolResult,
} from "./rex-tool-runtime.ts";
import type { RexToolJson } from "./rex-tool-schemas.ts";

const EXTENSION_VERSION = "0.1.0";

const operationsByName = new Map(rexToolOperations.map((operation) => [operation.name, operation]));

export function createRuntime(
  makeLayer: () => Layer.Layer<RexSdk, unknown> = () =>
    rexSdkLayerFromOptions({
      client: { kind: "agent", name: "pi-rex-codemode", version: EXTENSION_VERSION },
    }),
): RexToolRuntime {
  return new RexToolRuntime(makeLayer);
}

export async function runRexTool(
  runtime: RexToolRuntime,
  program: Effect.Effect<RexToolJson, unknown, RexSdk>,
  signal: AbortSignal | undefined,
): Promise<AgentToolResult<undefined>> {
  const exit = await runtime.run(program, signal);
  try {
    return toRexToolResult(exit);
  } catch (error) {
    // A configuration failure is cached by the runtime's Layer; rebuild it on the next call.
    if (error instanceof RexToolError && error.tag === "RexConfigurationError") {
      await runtime.dispose();
    }
    throw error;
  }
}

export function callOperation(
  runtime: RexToolRuntime,
  name: string,
  params: { readonly [key: string]: unknown },
  signal: AbortSignal | undefined,
): Promise<AgentToolResult<undefined>> {
  const operation = operationsByName.get(name);
  if (operation === undefined) {
    return Promise.reject(new RexToolError("UnknownTool", `Unknown Rex tool: ${name}`));
  }
  return runRexTool(runtime, makeRexToolProgram(operation, params, runtime.marks), signal);
}
