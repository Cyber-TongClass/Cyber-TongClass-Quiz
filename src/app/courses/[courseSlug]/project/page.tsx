"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import type { FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useQuizCommands, useQuizQuery } from "@/lib/api";
import type { ProjectSubmission } from "@/lib/quiz-contracts";

const labels: Record<ProjectSubmission["status"], string> = {
  pending: "等待评测",
  grading: "正在评测",
  passed: "评测通过",
  failed: "评测未通过",
  grader_error: "评测系统出错，可重新提交",
};
const checkLabels: Record<string, string> = {
  repository: "仓库检查", history: "Git 工作流程",
  native: "构建和测试", training: "模型训练", benchmark: "准确率",
};
const outcomes = { passed: "通过", failed: "未通过", skipped: "未运行", grader_error: "系统错误" };

function Submission({ item }: { item: ProjectSubmission }) {
  const result = item.result;
  return (
    <li className="rounded-xl border bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="font-semibold">{labels[item.status]}</p>
        <time className="text-sm text-slate-500" dateTime={new Date(item.updatedAt).toISOString()}>
          {new Date(item.updatedAt).toLocaleString("zh-CN")}
        </time>
      </div>
      <p className="mt-2 break-all text-sm text-slate-600">
        <a className="underline" href={item.repositoryUrl}>{item.repositoryUrl.replace("https://github.com/", "")}</a>
        <span> · </span>
        <a href={`${item.repositoryUrl}/commit/${item.commit}`} className="font-mono underline">{item.commit.slice(0, 8)}</a>
      </p>
      {result?.repositoryUnavailable && (
        <p className="mt-3 text-sm text-red-700">无法读取提交的版本。请确认仓库公开，并已推送 submission 分支。</p>
      )}
      {result?.accuracy !== undefined && <p className="mt-3 text-sm">留出集准确率 {(result.accuracy * 100).toFixed(2)}%</p>}
      {result?.durationSeconds !== undefined && <p className="mt-1 text-sm text-slate-600">评测用时 {result.durationSeconds.toFixed(1)} 秒</p>}
      {result && (
        <dl className="mt-3 space-y-1 text-sm">
          {Object.entries(checkLabels).map(([key, label]) => {
            const outcome = result.sections[key];
            return outcome && <div key={key} className="flex gap-3"><dt>{label}</dt><dd className="text-slate-600">{outcomes[outcome]}</dd></div>;
          })}
        </dl>
      )}
    </li>
  );
}

export default function Page() {
  const { courseSlug } = useParams<{ courseSlug: string }>();
  const { data, error } = useQuizQuery("projects:dashboard", { slug: courseSlug });
  const command = useQuizCommands();
  const [repositoryUrl, setRepositoryUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const active = data?.submissions.find(item => item.status === "pending" || item.status === "grading");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || active || !data?.open) return;
    setBusy(true);
    setFailure("");
    try {
      await command<string>("projects:submit", { slug: courseSlug, repositoryUrl }, "action");
    } catch (err) {
      const message = err as { data?: unknown };
      setFailure(typeof message.data === "string" ? message.data : "提交失败，请稍后重试。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="container-custom max-w-3xl space-y-6 py-12">
      <Link href={`/courses/${courseSlug}`} className="text-sm text-slate-600 underline">返回课程</Link>
      <h1 className="text-3xl font-bold">期末项目</h1>
      <p>将代码推送到公开 fork 的 <code>submission</code> 分支，然后提交仓库链接。</p>
      <a href="https://github.com/Cyber-TongClass/ToNG-workshop" className="text-sm underline">项目仓库与说明</a>
      {error && <p role="alert" className="text-red-700">无法加载项目，请确认已登录并加入课程。</p>}
      {!data && !error && <p role="status">正在加载…</p>}
      {data?.open === false && <p role="status">提交尚未开放。</p>}
      {data?.open && (
        <form onSubmit={submit} className="space-y-3 rounded-xl border bg-white p-5 shadow-sm">
          <Label htmlFor="repository">GitHub 仓库链接</Label>
          <Input id="repository" type="url" required maxLength={200} placeholder="https://github.com/username/ToNG-workshop"
            value={repositoryUrl} onChange={event => setRepositoryUrl(event.target.value)} disabled={busy || !!active} />
          <Button type="submit" disabled={busy || !!active}>{busy ? "正在提交…" : "提交评测"}</Button>
          {failure && <p role="alert" className="text-red-700">{failure}</p>}
        </form>
      )}
      {!!data?.submissions.length && (
        <section aria-labelledby="results">
          <h2 className="mb-3 text-xl font-semibold" id="results">评测记录</h2>
          <ul className="space-y-3" aria-live="polite">
            {data.submissions.map(item => <Submission key={item.id} item={item} />)}
          </ul>
        </section>
      )}
    </main>
  );
}
