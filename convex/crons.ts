import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();
crons.interval("reap stale roasts", { minutes: 5 }, internal.roasts.reapStale, {});
// The before and after experiment on the numbers page. Stops by itself after server/probe.ts ROUNDS.
crons.interval("experiment round", { minutes: 2 }, internal.probe.round, {});
export default crons;
