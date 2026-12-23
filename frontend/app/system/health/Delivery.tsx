"use client";

import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";

type Snapshot = {
  counts: Record<string, number>;
  dead: { id: number; task_id: string; kind: string; attempts: number; last_error: string }[];
  usage: { source: string; model: string; calls: number; tokens: number; cost_usd: string; failures: number }[];
};

export function Delivery() {
  const [data, setData] = useState<Snapshot>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  // 仅管理员能手动重投已耗尽重试次数的任务，不自动重复提交。
  async function refresh(retryId?: number, before?: number) {
    setBusy(true);
    setError("");
    try {
      if (retryId) await apiFetch(`/api/system/delivery/${retryId}/retry`, { method: "POST" });
      const { data: next } = await apiFetch<Snapshot>("/api/system/delivery" + (before ? "?before=" + before : ""));
      setData(previous => before && previous ? { ...next, dead: [...previous.dead, ...next.dead] } : next);
    } catch {
      setError("请刷新核对事件状态，或检查系统管理权限。");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => { void refresh(); }, []);
  return <section className="command-panel">
    <div className="panel-header">
      <h2>任务投递与模型消耗</h2>
      <button className="button-secondary" disabled={busy} onClick={() => refresh()}>刷新投递状态</button>
    </div>
    {error && <p role="alert">{error}</p>}
    {data && <>
      <div className="page-actions">
        {Object.entries({ pending: "待投递", queued: "已认领", running: "执行中", done: "已完成", dead: "待处理失败" })
          .map(([key, label]) => <span className="pill" key={key}>{label} {data.counts[key] || 0}</span>)}
      </div>
      {data.dead.map(row => <div className="panel-header" key={row.id}>
        <span>{row.task_id} · {row.kind === "risk" ? "风险重算" : "刷新日报"} · 已尝试 {row.attempts} 次 · {row.last_error}</span>
        <button disabled={busy} className="button-secondary" onClick={() => refresh(row.id)}>重新投递</button>
      </div>)}
      {data.dead.length < data.counts.dead && <button disabled={busy} className="ghost-button"
        onClick={() => refresh(undefined, data.dead[data.dead.length - 1]?.id)}>查看更多失败事件</button>}
      <strong>今日调用 · 未配置价格的模型按 0 美元估算</strong>
      {data.usage.length ? data.usage.map(item => <div key={item.source + item.model}>
        {item.source} · {item.model} · {item.calls} 次 · 失败 {item.failures} 次 · {item.tokens} Token · ${item.cost_usd}
      </div>) : <span>今日暂无模型调用</span>}
    </>}
  </section>;
}
