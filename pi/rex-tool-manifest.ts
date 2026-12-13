/**
 * Structural types for the generated Rex codemode tool manifest. Kept free of `src/` and `effect`
 * imports so `pi/index.ts` can register every tool without loading the SDK at startup.
 */
import type { ToolAnnotations } from "@earendil-works/pi-coding-agent";

export type RexToolJsonSchema = { readonly [key: string]: unknown };

export interface RexToolManifestEntry {
  readonly name: string;
  readonly description: string;
  readonly annotations: ToolAnnotations;
  readonly parameters: RexToolJsonSchema;
  readonly outputSchema: RexToolJsonSchema;
}
