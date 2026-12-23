"use client";

import { Aurora } from "@/components/layout/Appearance";
import { ShieldAlert, AlertCircle, ClipboardCheck, ListChecks, ArrowUpRight, Sparkles } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";


import { AppShell } from "@/components/layout/AppShell";
import { apiFetch } from "@/lib/api";

type Section = "risks" | "approvals" | "tasks" | "reports";
type Overview = {
  risks: { high?: number; medium?: number; total?: number; status?: string };
  approvals: { pending?: number; status?: string };
  tasks: { active?: number; status?: string };
  reports: { summary?: string; suggestions?: string; status?: string };
};
const labels = { risks: "客户风险", approvals: "审批", tasks: "销售任务", reports: "经营日报" };

export default function DashboardPage() {
  const [dashView, setDashView] = useState<"signals" | "brief">("signals");
  const [data, setData] = useState<Partial<Overview>>({});

  // 首屏只发一次聚合请求；重试按模块合并，避免覆盖其他模块的更新。
  async function load(section?: Section, signal?: AbortSignal) {
    const names = section ? [section] : Object.keys(labels) as Section[];
    function show(status: string) {
      const changes = Object.fromEntries(names.map(name => [name, { status }]));
      setData(previous => ({ ...previous, ...changes }));
    }
    show("加载中");
    try {
      const timeout = AbortSignal.timeout(12000);
      const response = await apiFetch<Overview>("/api/dashboard/overview" + (section ? "?section=" + section : ""), {
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout
      });
      if (names.some(name => !response.data?.[name])) throw new Error("缺少模块数据");
      if (!signal?.aborted) setData(previous => ({ ...previous, ...response.data }));
    } catch {
      if (!signal?.aborted) show("加载失败");
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    void load(undefined, controller.signal);
    return () => controller.abort();
  }, []);

  function moduleState(name: Section) {
    const status = data[name]?.status ?? (data[name] ? "" : "加载中");
    return { label: labels[name], status, retry: () => load(name) };
  }
  const risks = moduleState("risks");
  const tasks = moduleState("tasks");
  const approvals = moduleState("approvals");
  const reports = moduleState("reports");
  const failures = [risks, approvals, tasks, reports].filter(item => item.status === "加载失败");
  const { high, medium, total = 0 } = data.risks || {};
  const pending = data.approvals?.pending;
  const active = data.tasks?.active;
  const latestReport = data.reports;

  const commandSignals = [
    { label: "风险", status: risks.status, title: high ? "优先跟进高风险客户" : "暂无高风险客户",
      text: high ? `有 ${high} 个高风险客户，建议到风险中心查看原因和跟进建议。` : "可以继续检查中风险客户的跟进情况。" },
    { label: "审批", status: approvals.status, title: pending ? "有待处理审批" : "暂无待处理审批",
      text: pending ? `有 ${pending} 条建议等待主管确认。` : "审批队列已清空。" },
    { label: "执行", status: tasks.status, title: active ? "有待办或进行中的任务" : "暂无未完成任务",
      text: active ? `共 ${active} 条任务，建议核对负责人和截止时间。` : "可查看风险中心是否有新的跟进建议。" }
  ];

  // 图表与卡片使用同一批接口数据，避免额外请求。
  const metrics = [
    { name: "高风险客户", value: high, source: risks, Icon: ShieldAlert, tone: "red", path: "/risks" },
    { name: "中风险客户", value: medium, source: risks, Icon: AlertCircle, tone: "orange", path: "/risks" },
    { name: "待审批", value: pending, source: approvals, Icon: ClipboardCheck, tone: "blue", path: "/approvals" },
    { name: "待办及进行中", value: active, source: tasks, Icon: ListChecks, tone: "green", path: "/tasks" }
  ];
  const highShare = total ? (high || 0) / total * 100 : 0;
  const combined = total ? highShare + (medium || 0) / total * 100 : 0;

  return (
    <AppShell>
      <section className="overview-hero">
        <Aurora />
        <div>
          <h1>经营驾驶舱</h1>
          <p>{high ? `有 ${high} 个高风险客户，建议优先安排跟进。` : "查看客户风险、待审批建议与销售进度。"}</p>
          <Link className="button" href="/agent-chat"><Sparkles size={16}/>询问 AI 助手</Link>
        </div>
      </section>

      <div aria-live="polite">
        {failures.map(({ label, status, retry }) => (
          <div className="panel-header" key={label}>
            <span>{label}{status}</span>
            <button className="button-secondary" type="button" onClick={retry}>重试{label}</button>
          </div>
        ))}
      </div>

      <section className="metric-grid dash-metrics">
        {metrics.map(({name, value, source, Icon, tone, path}) => (
          <Link className={`metric-card ${tone}`} key={name} href={path} aria-disabled={source.status === "无权限"}
            onClick={event => { if (source.status === "无权限") event.preventDefault(); }}>
            <span className="metric-label"><Icon size={18}/>{name}<ArrowUpRight size={16}/></span>
            <strong className="metric-value">{value ?? source.status}</strong>
          </Link>
        ))}
      </section>

      <div className="section-eyebrow-row">
        <p className="eyebrow">Workspace</p>
        <div className="workspace-tabs">
          <button
            className={`workspace-tab ${dashView === "signals" ? "workspace-tab-active" : ""}`}
            onClick={() => setDashView("signals")}
            type="button"
          >
            <span className="workspace-tab-dot" />
            经营信号
          </button>
          <button
            className={`workspace-tab ${dashView === "brief" ? "workspace-tab-active" : ""}`}
            onClick={() => setDashView("brief")}
            type="button"
          >
            <span className="workspace-tab-dot" />
            执行概览
          </button>
        </div>
      </div>

      {dashView === "signals" ? (
        <section className="workspace-grid">
          <article className="command-panel">
            <div className="panel-header">
              <div>
                <p className="eyebrow">Command Signals</p>
                <h2>经营信号</h2>
              </div>
            </div>
            <div className="insights">
              {commandSignals.map((item, index) => (
                <div key={item.label}>
                  <b>0{index + 1}</b>
                  <div><strong>{item.status ? item.label : item.title}</strong>
                  <p>{item.status || item.text}</p></div>
                </div>
              ))}
            </div>
          </article>
          <article className="command-panel">
            <div className="panel-header"><h2>客户风险分布</h2></div>
            {total ? <div className="breakdown">
              <div className="donut" aria-hidden="true" style={{background: `conic-gradient(var(--rose) ${highShare}%, var(--amber) 0 ${combined}%, var(--line) 0)`}}>
                <span>{total}<small>客户总数</small></span>
              </div>
              <div>
                <p className="red">高风险 <b>{high}</b></p>
                <p className="orange">中风险 <b>{medium}</b></p>
                <p>其他 <b>{total - (high || 0) - (medium || 0)}</b></p>
              </div>
            </div> : <p>{risks.status || "暂无风险快照"}</p>}
          </article>
        </section>
      ) : (
        <section className="workspace-grid">
          <article className="command-panel">
            <div className="panel-header">
              <div>
                <p className="eyebrow">Daily Brief</p>
                <h2>最新经营摘要</h2>
              </div>
              <Link className="button-secondary" href="/reports">
                打开日报
              </Link>
            </div>
            <div className="summary-item">
              <strong>{reports.status || latestReport?.summary || "还没有生成日报"}</strong>
              <p>
                {reports.status ? null : latestReport?.suggestions ||
                  "建议先触发风险扫描，再生成日报。"}
              </p>
            </div>
          </article>

          <article className="command-panel">
            <div className="panel-header">
              <div>
                <p className="eyebrow">Closed Loop</p>
                <h2>系统闭环</h2>
              </div>
            </div>
            <div className="detail-list">
              <div className="detail-item">
                <strong>风险识别</strong>
                <p>规则引擎先判断客户是否异常，避免 LLM 直接参与风险定级。</p>
              </div>
              <div className="detail-item">
                <strong>AI 解释与建议</strong>
                <p>Agent 结合知识库与上下文给出理由、建议和推荐话术。</p>
              </div>
              <div className="detail-item">
                <strong>人工审批与执行</strong>
                <p>主管确认后建议变成正式任务，执行结果回流经营视图。</p>
              </div>
            </div>
          </article>
        </section>
      )}
    </AppShell>
  );
}
