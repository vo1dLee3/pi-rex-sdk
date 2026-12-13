/**
 * Exposes rex-sdk to pi codemode scripts under the `rex` namespace (`rex__<path>`, callable as
 * `tools.rex.<namespace>.<method>(args)` or `tools.rex__<namespace>__<method>(args)`).
 *
 * Every operation tool is deferred so startup never bloats the prompt, and discovered through pi's
 * native `api()` helper. Tools register from a static manifest so pi startup never loads the SDK
 * or Effect; the execution module is imported on the first tool call.
 */
import type {
  AgentToolResult,
  ExtensionAPI,
  ToolDefinition,
  ToolNamespace,
} from "@earendil-works/pi-coding-agent";
import type { Effect, Layer } from "effect";
import type { TSchema } from "typebox";
import type { RexSdk } from "../src/index.ts";
import { rexToolManifest } from "./generated/rex-tool-manifest.ts";
import type { RexToolManifestEntry } from "./rex-tool-manifest.ts";
import type { RexToolRuntime } from "./rex-tool-runtime.ts";

/** Cross-cutting rules kept within pi's 400-char inline header limit for `api()` answers. */
export const rexToolInstructions =
  "Terms: session=workspace, window=tab, block=pane. Pass block:<uuid> directly as sessionId (resolves to its session). Run commands: terminals.writeLine returns markId; pass since: markId to terminals.waitForOutput, or use terminals.waitForQuiet; waits require timeoutMs and resolve { timedOut, ... }. Errors start with the SDK tag; requestTimeoutMs defaults to 10000.";

export const rexToolNamespace: ToolNamespace = {
  name: "rex",
  description: "Rex sessions, windows, blocks (panes), terminals, and events.",
  instructions: rexToolInstructions,
};

/** Maps an SDK operation name (`terminals_writeLine`) to its pi codemode tool name (`rex__terminals__writeLine`). */
export function rexToolName(operationName: string): string {
  return `rex__${operationName.replaceAll("_", "__")}`;
}

/** A registered tool and the function its `execute` delegates to, for callers without a pi context. */
export interface RexCodemodeTool {
  readonly definition: ToolDefinition<TSchema, undefined>;
  readonly call: (params: unknown, signal?: AbortSignal) => Promise<AgentToolResult<undefined>>;
}

type RexToolExecutionModule = typeof import("./rex-tool-execution.ts");

/** Lazily loads `pi/rex-tool-execution.ts` and the SDK runtime on the first call. */
export class LazyRexToolRuntime {
  readonly #makeLayer: (() => Layer.Layer<RexSdk, unknown>) | undefined;
  readonly #loadModule: () => Promise<RexToolExecutionModule>;
  #modulePromise: Promise<RexToolExecutionModule> | undefined;
  #runtime: RexToolRuntime | undefined;

  constructor(
    makeLayer?: () => Layer.Layer<RexSdk, unknown>,
    loadModule: () => Promise<RexToolExecutionModule> = () => import("./rex-tool-execution.ts"),
  ) {
    this.#makeLayer = makeLayer;
    this.#loadModule = loadModule;
  }

  async #ensure(): Promise<{
    readonly execution: RexToolExecutionModule;
    readonly runtime: RexToolRuntime;
  }> {
    if (this.#modulePromise === undefined) {
      this.#modulePromise = this.#loadModule().catch((error: unknown) => {
        this.#modulePromise = undefined;
        throw error;
      });
    }
    const execution = await this.#modulePromise;
    this.#runtime ??= execution.createRuntime(this.#makeLayer);
    return { execution, runtime: this.#runtime };
  }

  async run<A>(effect: Effect.Effect<A, unknown, RexSdk>, signal: AbortSignal | undefined) {
    const { runtime } = await this.#ensure();
    return runtime.run(effect, signal);
  }

  async callOperation(
    name: string,
    params: { readonly [key: string]: unknown },
    signal: AbortSignal | undefined,
  ): Promise<AgentToolResult<undefined>> {
    const { execution, runtime } = await this.#ensure();
    return execution.callOperation(runtime, name, params, signal);
  }

  async dispose(): Promise<void> {
    const runtime = this.#runtime;
    this.#runtime = undefined;
    await runtime?.dispose();
  }
}

function paramsObject(params: unknown): { readonly [key: string]: unknown } {
  return typeof params === "object" && params !== null ? { ...params } : {};
}

function toRexCodemodeTool(
  entry: RexToolManifestEntry,
  runtime: LazyRexToolRuntime,
): RexCodemodeTool {
  const call = (params: unknown, signal?: AbortSignal) =>
    runtime.callOperation(entry.name, paramsObject(params), signal);
  return {
    call,
    definition: {
      name: rexToolName(entry.name),
      label: `rex ${entry.name.replaceAll("_", ".")}`,
      description: entry.description,
      parameters: entry.parameters,
      outputSchema: entry.outputSchema,
      exposure: "deferred",
      namespace: rexToolNamespace,
      annotations: entry.annotations,
      execute: (_toolCallId, params, signal) => call(params, signal),
    },
  };
}

/** Whether this pi process should register Rex tools: inside a Rex terminal, or when forced on. */
export function shouldRegisterRexTools(env: NodeJS.ProcessEnv): boolean {
  if (env.PI_REX_CODEMODE === "0") return false;
  return (
    env.PI_REX_CODEMODE === "1" ||
    env.REX_SESSION !== undefined ||
    env.REX_BLOCK !== undefined ||
    env.REX_SERVER !== undefined
  );
}

/** The part of pi's ExtensionAPI the Rex tools use. */
export interface RexToolRegistrar {
  registerTool(tool: ToolDefinition<TSchema, undefined>): void;
  on(event: "session_shutdown", handler: () => unknown): unknown;
}

/**
 * Registers every Rex operation tool from the static manifest. The SDK and runtime are loaded on
 * the first call and disposed with the session.
 */
export function registerRexCodemodeTools(
  pi: RexToolRegistrar,
  options: {
    readonly makeLayer?: () => Layer.Layer<RexSdk, unknown>;
  } = {},
): { readonly runtime: LazyRexToolRuntime; readonly tools: ReadonlyMap<string, RexCodemodeTool> } {
  const runtime = new LazyRexToolRuntime(options.makeLayer);
  const tools = new Map<string, RexCodemodeTool>();
  for (const entry of rexToolManifest) {
    const tool = toRexCodemodeTool(entry, runtime);
    tools.set(tool.definition.name, tool);
  }
  for (const tool of tools.values()) pi.registerTool(tool.definition);
  pi.on("session_shutdown", () => runtime.dispose());
  return { runtime, tools };
}

export default function rexCodemodeExtension(pi: ExtensionAPI) {
  if (!shouldRegisterRexTools(process.env)) return;
  registerRexCodemodeTools(pi);
}
