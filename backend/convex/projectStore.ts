import { internalMutation } from "./_generated/server";
import type { QueryCtx, MutationCtx } from "./_generated/server";
import { ConvexError, v } from "convex/values";
import { access, student } from "./lib";
import { graderStatus, result } from "./projectFields";

export function projectCourse(slug: string) {
  return !!process.env.TONG_PROJECT_COURSE && slug === process.env.TONG_PROJECT_COURSE;
}

export async function projectAccess(ctx: QueryCtx | MutationCtx, token: string, slug: string) {
  const user = await student(ctx, token);
  const course = await ctx.db.query("courses").withIndex("slug", q => q.eq("slug", slug)).unique();
  if (!course || !projectCourse(course.slug)) throw new ConvexError("此课程暂无期末项目。");
  await access(ctx, user._id, course._id);
  return { course, user };
}

function rehearsal() {
  const settings = process.env.TONG_PROJECT_REHEARSAL;
  if (!settings) return null;
  const [endsAt, ...repositories] = settings.split(",").map(Number);
  return {
    active: Number.isSafeInteger(endsAt) && endsAt > Date.now() &&
      repositories.length > 0 && repositories.every(id => Number.isSafeInteger(id) && id > 0),
    repositories,
  };
}

export function projectOpen() {
  return rehearsal()?.active ?? (process.env.TONG_PROJECT_OPEN === "true");
}

export function rehearsalAllows(repositoryId: number) {
  const window = rehearsal();
  return !!window?.active && window.repositories.includes(repositoryId);
}

function checkOpen(repositoryId?: number) {
  if (!projectOpen()) throw new ConvexError("提交尚未开放。");
  if (process.env.TONG_PROJECT_REHEARSAL && repositoryId !== undefined && !rehearsalAllows(repositoryId))
    throw new ConvexError("当前仅接受指定的测试仓库。");
}

export const reserveLookup = internalMutation({
  args: { token: v.string(), slug: v.string() },
  handler: async (ctx, args) => {
    const { user } = await projectAccess(ctx, args.token, args.slug);
    checkOpen();
    const key = "project-lookup:" + user._id;
    const existing = await ctx.db.query("limits").withIndex("key", q => q.eq("key", key)).unique();
    const now = Date.now();
    if (existing && existing.reset > now) throw new ConvexError("请稍后重试。");
    if (existing) await ctx.db.patch(existing._id, { reset: now + 5000 });
    else await ctx.db.insert("limits", { key, count: 1, reset: now + 5000 });
  },
});

export const enqueue = internalMutation({
  args: {
    token: v.string(), slug: v.string(), repositoryId: v.number(),
    repositoryUrl: v.string(), commit: v.string(),
  },
  handler: async (ctx, args) => {
    const { course, user } = await projectAccess(ctx, args.token, args.slug);
    checkOpen(args.repositoryId);
    const prior = await ctx.db.query("projectSubmissions")
      .withIndex("studentCourse", q => q.eq("student", user._id).eq("course", course._id))
      .order("desc").first();
    if (prior && (prior.status === "pending" || prior.status === "grading")) {
      if (prior.repositoryId === args.repositoryId && prior.commit === args.commit) return prior._id;
      throw new ConvexError("已有提交正在评测，请等待结果。");
    }
    if (prior && prior.repositoryId === args.repositoryId && prior.commit === args.commit &&
        prior.status !== "grader_error" && !prior.result?.repositoryUnavailable) return prior._id;
    const repository = await ctx.db.query("projectSubmissions")
      .withIndex("repository", q => q.eq("course", course._id).eq("repositoryId", args.repositoryId)).first();
    if (repository && repository.student !== user._id)
      throw new ConvexError("此仓库已由另一位同学提交。");
    return await ctx.db.insert("projectSubmissions", {
      course: course._id, student: user._id, repositoryId: args.repositoryId,
      repositoryUrl: args.repositoryUrl, commit: args.commit, status: "pending", updatedAt: Date.now(),
    });
  },
});

const LEASE_MS = 60_000;

export const claim = internalMutation({
  args: { lease: v.string() },
  handler: async (ctx, { lease }) => {
    const now = Date.now();
    const expired = await ctx.db.query("projectSubmissions")
      .withIndex("queue", q => q.eq("status", "grading").lte("leasedUntil", now)).first();
    const pending = expired ?? await ctx.db.query("projectSubmissions")
      .withIndex("queue", q => q.eq("status", "pending")).first();
    if (!pending) return null;
    await ctx.db.patch(pending._id, { status: "grading", lease, leasedUntil: now + LEASE_MS, updatedAt: now });
    return { id: pending._id, repositoryUrl: pending.repositoryUrl, commit: pending.commit, lease };
  },
});

export const report = internalMutation({
  args: { id: v.id("projectSubmissions"), lease: v.string(), status: graderStatus, result: v.optional(result) },
  handler: async (ctx, args) => {
    const job = await ctx.db.get(args.id);
    if (!job || job.lease !== args.lease) return false;
    if (job.status !== "grading") return job.status === args.status;
    const now = Date.now();
    if (args.status === "grading") {
      if (args.result !== undefined) return false;
      await ctx.db.patch(job._id, { leasedUntil: now + LEASE_MS });
    } else {
      if (!args.result) return false;
      await ctx.db.patch(job._id, { status: args.status, result: args.result, updatedAt: now, leasedUntil: undefined });
    }
    return true;
  },
});
