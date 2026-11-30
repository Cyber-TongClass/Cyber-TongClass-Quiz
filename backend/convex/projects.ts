import { action, query } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { ConvexError, v } from "convex/values";
import { projectAccess, projectOpen, rehearsalAllows } from "./projectStore";

const upstream = "cyber-tongclass/tong-workshop";
const githubPath = /^[a-z\d-]{1,39}\/[a-z\d_.-]{1,100}$/i;

export const dashboard = query({
  args: { token: v.string(), slug: v.string() },
  handler: async (ctx, args) => {
    const { course, user } = await projectAccess(ctx, args.token, args.slug);
    const rows = await ctx.db.query("projectSubmissions")
      .withIndex("studentCourse", q => q.eq("student", user._id).eq("course", course._id))
      .order("desc").take(20);
    return {
      open: projectOpen(),
      submissions: rows.map(row => ({
        id: row._id, repositoryUrl: row.repositoryUrl, commit: row.commit,
        status: row.status, updatedAt: row.updatedAt, result: row.result,
      })),
    };
  },
});

async function github(path: string) {
  const token = process.env.TONG_PROJECT_GITHUB_TOKEN;
  let response: Response;
  try {
    response = await fetch("https://api.github.com/repos/" + path, {
      headers: { Accept: "application/vnd.github+json", ...(token ? { Authorization: "Bearer " + token } : {}) },
      // Resolve the exact URL provided by the student.
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw new ConvexError("暂时无法连接 GitHub，请稍后重试。");
  }
  if (response.status === 404) throw new ConvexError("找不到公开仓库或 submission 分支。");
  if (!response.ok) throw new ConvexError("GitHub 暂时无法验证仓库，请稍后重试。");
  return await response.json();
}

export const submit = action({
  args: { token: v.string(), slug: v.string(), repositoryUrl: v.string() },
  handler: async (ctx, args): Promise<Id<"projectSubmissions">> => {
    const raw = args.repositoryUrl.trim();
    const match = /^https:\/\/github\.com\/([\w./-]+)\/?$/i.exec(raw);
    const path = match?.[1].replace(/\/$/, "").replace(/\.git$/i, "");
    if (!path || !githubPath.test(path) || /\/\.{1,2}$/.test(path))
      throw new ConvexError("请输入公开 GitHub 仓库的链接。");
    await ctx.runMutation(internal.projectStore.reserveLookup, { token: args.token, slug: args.slug });
    const repo = await github(path);
    const courseFork = repo.fork === true && repo.source?.full_name?.toLowerCase() === upstream;
    if (repo.private !== false || !Number.isSafeInteger(repo.id) ||
        typeof repo.full_name !== "string" || !githubPath.test(repo.full_name) ||
        (!courseFork && !rehearsalAllows(repo.id)))
      throw new ConvexError("请提交 ToNG-workshop 的公开 fork。");
    const branch = await github(repo.full_name + "/branches/submission");
    const commit = branch.commit?.sha;
    if (typeof commit !== "string" || !/^[a-f0-9]{40}$/.test(commit))
      throw new ConvexError("找不到有效的 submission 提交。");
    return await ctx.runMutation(internal.projectStore.enqueue, {
      token: args.token, slug: args.slug, repositoryId: repo.id,
      repositoryUrl: "https://github.com/" + repo.full_name, commit,
    });
  },
});
