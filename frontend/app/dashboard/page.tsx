"use client";

import { Aurora } from "@/components/layout/Appearance";
import { ShieldAlert, AlertCircle, ClipboardCheck, ListChecks, ArrowUpRight, Sparkles } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";


import { AppShell } from "@/components/layout/AppShell";
import { apiFetch, getStoredUser, hasAnyPermission } from "@/lib/api";

type RiskSnapshot = { risk_level: string };
type Approval = { status: string };
type Task = { status: string };
type Report = { report_id: string; summary: string; suggestions: string };

// 每个模块独立请求，慢接口或局部故障不会挡住其他指标。
function useDashboardList<T>(path: string, label: string, permissions: string[]) {
  const [attempt, setAttempt] = useState(0);
  const [items, setItems] = useState<T[] | null>(null);
  const [status, setStatus] = useState("加载中");

  useEffect(() => {
    if (!hasAnyPermission(getStoredUser(), permissions)) {
      setStatus("无权限");
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 12000);
    let active = true;
    apiFetch<T[]>(path, { signal: controller.signal })
      .then(({ data }) => {
        if (!Array.isArray(data)) throw new Error("接口未返回列表");
        if (active) {
          setItems(data);
          setStatus("");
        }
      })
      .catch(() => {
        if (active) setStatus(controller.signal.aborted ? "请求超时" : "加载失败");
      })
      .finally(() => window.clearTimeout(timer));

    // 页面切换时取消请求，防止旧响应覆盖新状态。
    return () => {
      active = false;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [path, permissions, attempt]);

  function retry() {
    setStatus("加载中");
    setAttempt((value) => value + 1);
  }

  return { label, items, status, retry, failed: status === "加载失败" || status === "请求超时" };
}

// 权限列表保持引用稳定，避免每次渲染都重新发请求。
const riskPermissions = ["crm:risk:read:team", "crm:risk:read:all"];
const approvalPermissions = ["approval:review:agent_task"];
const taskPermissions = ["task:read:self", "task:read:team", "task:read:all"];
const reportPermissions = ["report:read:team", "report:read:all"];

export default function DashboardPage() {
  const [dashView, setDashView] = useState<"signals" | "brief">("signals");
  const risks = useDashboardList<RiskSnapshot>("/api/risk/snapshots", "客户风险", riskPermissions);
  const approvals = useDashboardList<Approval>("/api/approvals", "审批", approvalPermissions);
  const tasks = useDashboardList<Task>("/api/tasks", "销售任务", taskPermissions);
  const reports = useDashboardList<Report>("/api/reports", "经营日报", reportPermissions);
  const failures = [risks, approvals, tasks, reports].filter((section) => section.failed);

  // 未返回数据时保留空值，只有成功返回的空列表才显示为零。
  const high = risks.items?.filter((item) => item.risk_level === "high").length;
  const medium = risks.items?.filter((item) => item.risk_level === "medium").length;
  const pending = approvals.items?.filter((item) => item.status === "pending").length;
  const active = tasks.items?.filter((item) => ["pending", "in_progress"].includes(item.status)).length;
  const latestReport = reports.items?.[0];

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
  const total = risks.items?.length || 0;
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
