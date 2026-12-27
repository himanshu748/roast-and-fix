/* eslint-disable */
/**
 * Generated utilities. Overwritten by `npx convex dev` / `npx convex deploy`.
 */
import type { ApiFromModules, FilterApi, FunctionReference } from "convex/server";
import type * as crons from "../crons.js";
import type * as debug from "../debug.js";
import type * as numbers from "../numbers.js";
import type * as pipeline from "../pipeline.js";
import type * as probe from "../probe.js";
import type * as roasts from "../roasts.js";
declare const fullApi: ApiFromModules<{ crons: typeof crons; debug: typeof debug; numbers: typeof numbers; pipeline: typeof pipeline; probe: typeof probe; roasts: typeof roasts }>;
export declare const api: FilterApi<typeof fullApi, FunctionReference<any, "public">>;
export declare const internal: FilterApi<typeof fullApi, FunctionReference<any, "internal">>;
