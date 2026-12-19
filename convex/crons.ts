import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();
crons.interval("reap stale roasts", { minutes: 5 }, internal.roasts.reapStale, {});
export default crons;
