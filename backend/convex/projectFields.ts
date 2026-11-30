import { v } from "convex/values";

export const status = v.union(v.literal("pending"), v.literal("grading"),
  v.literal("passed"), v.literal("failed"), v.literal("grader_error"));
export const graderStatus = v.union(v.literal("grading"), v.literal("passed"),
  v.literal("failed"), v.literal("grader_error"));
const checkStatus = v.union(v.literal("passed"), v.literal("failed"),
  v.literal("skipped"), v.literal("grader_error"));
export const result = v.object({
  durationSeconds: v.optional(v.number()),
  accuracy: v.optional(v.number()),
  sections: v.record(v.string(), checkStatus),
  repositoryUnavailable: v.optional(v.boolean()),
});
