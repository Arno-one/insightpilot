"use client";

import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { Suspense, useEffect, useRef, useState } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  ArrowUp,
  Check,
  Copy,
  History,
  MessageCircle,
  PenSquare,
  RotateCcw,
  Sparkles,
  Square,
  UserRound,
  X,
} from "lucide-react";
import { AppShell } from "@/components/layout/AppShell";
import { apiFetch, requestWithAuth } from "@/lib/api";
import s from "./page.module.css";

type Session = { session_id: string; title: string; related_customer_id: string | null };
type Customer = { customer_id: string; customer_name: string };
type Message = {
  id: string;
  role: "user" | "assistant";
  content: string;
  suggestions?: string[];
  approval?: boolean;
  retry?: boolean;
};
type Event = { status?: string; delta?: string; done?: Message; user_id?: string; error?: string };
const root = "/api/agent/chat/sessions";
const starters = ["本月高风险客户有多少？", "待审批的建议有多少？", "本月新增了多少客户？"];
const personal = ["这个客户为什么风险高？", "帮我准备回访话术", "生成跟进计划"];

// 按换行解析数据包，兼容中文字符和一条消息分散在多个网络分片的情况。
async function readAnswer(response: Response, consume: (event: Event) => void) {
  if (!response.body) throw new Error("没有收到回复，请重试。");
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = "";
  let finished = false;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      const lines = (pending + value).split("\n");
      pending = lines.pop() || "";
      for (const line of lines) {
        if (!line) continue;
        const event: Event = JSON.parse(line);
        if (event.error) throw new Error(event.error);
        if (event.done) finished = true;
        consume(event);
      }
    }
    if (!finished) throw new Error("回答中断了，请重新打开对话核对结果。");
  } finally {
    reader.releaseLock();
  }
}

function Conversation() {
  const initial = useSearchParams().get("customerId") || "";
  const [sessions, setSessions] = useState<Session[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [customer, setCustomer] = useState(initial);
  const [active, setActive] = useState<Session | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState("");
  const [history, setHistory] = useState(false);
  const [progress, setProgress] = useState("");
  const [confirm, setConfirm] = useState<{ id: string; text: string } | null>(null);
  const request = useRef<AbortController | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const feed = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const last = messages.at(-1);

  function fresh(id = "") {
    setCustomer(id);
    setMessages([]);
    setActive(null);
    setDraft("");
    setError("");
    setHistory(false);
    setConfirm(null);
    pinned.current = true;
  }

  async function open(session: Session) {
    setLoading(true);
    setError("");
    try {
      const response = await apiFetch<Message[]>(root + "/" + session.session_id + "/answers");
      fresh(session.related_customer_id || "");
      setActive(session);
      setMessages(response.data);
    } catch {
      setError("暂时无法打开这段对话，请稍后重试。");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let mounted = true;
    Promise.all([
      apiFetch<Session[]>(root + "?limit=80"),
      apiFetch<Customer[]>("/api/crm/customers?limit=80"),
    ])
      .then(([list, people]) => {
        if (!mounted) return;
        setCustomers(people.data);
        setSessions(list.data);
        const selected = initial ? list.data.find((x) => x.related_customer_id === initial) : list.data[0];
        if (selected) void open(selected);
        else setLoading(false);
      })
      .catch(() => {
        if (mounted) {
          setError("无法加载对话，请刷新页面。");
          setLoading(false);
        }
      });
    return () => {
      mounted = false;
      request.current?.abort();
    };
  }, [initial]);

  useEffect(() => {
    if (feed.current && pinned.current) feed.current.scrollTop = feed.current.scrollHeight;
  }, [messages, progress, loading]);
  useEffect(() => {
    if (input.current) {
      input.current.style.height = "auto";
      input.current.style.height = input.current.scrollHeight + "px";
    }
  }, [draft]);

  async function close() {
    if (!active || !window.confirm("关闭后，这段对话将从最近对话中移除。确定关闭吗？")) return;
    setLoading(true);
    try {
      await apiFetch(root + "/" + active.session_id + "/close", { method: "POST" });
      setSessions((list) => list.filter((item) => item.session_id !== active.session_id));
      fresh();
    } catch {
      setError("未能关闭对话，请稍后再试。");
    } finally {
      setLoading(false);
    }
  }

  async function send(raw: string, approved?: string) {
    const content = raw.trim();
    if (!content || request.current || loading) return;
    const controller = new AbortController();
    request.current = controller;
    const signal = controller.signal;
    pinned.current = true;
    if (raw === draft) setDraft("");
    setError("");
    setConfirm(null);
    setBusy(true);
    setProgress("正在思考");
    // 重新生成保留原对话记录，审批类回复由后端禁止显示重试入口。
    const previous = messages;
    const pending: Message = { id: "sending", role: "user", content };
    setMessages([...previous, pending]);
    let partial = "";
    try {
      let session = active;
      if (!session) {
        const result = await apiFetch<Session>(root, {
          method: "POST",
          signal,
          body: JSON.stringify({
            title: content.slice(0, 52),
            agent_scope: customer ? "risk" : "general",
            related_customer_id: customer || null,
          }),
        });
        session = result.data;
        setActive(session);
      }
      const current = session;
      setSessions((list) => [current, ...list.filter((x) => x.session_id !== current.session_id)]);
      const response = await requestWithAuth(root + "/" + current.session_id + "/answers", {
        signal,
        method: "POST",
        body: JSON.stringify({ content, confirmed_message: approved }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(response.status === 409 ? body.detail : "这次没有发送成功，请稍后再试。");
      }
      if (response.headers.get("content-type")?.includes("application/json")) {
        const body = await response.json();
        if (!body.confirm) throw new Error("未收到回答，请稍后再试。");
        setMessages(previous);
        setConfirm({ id: body.confirm, text: content });
        return;
      }
      await readAnswer(response, (event) => {
        if (signal.aborted) return;
        if (event.status) setProgress(event.status);
        if (event.delta) {
          partial += event.delta;
          setProgress("");
          setMessages([...previous, pending, { id: "stream", role: "assistant", content: partial }]);
        }
        if (event.done) setMessages([...previous, { ...pending, id: event.user_id! }, event.done]);
      });
    } catch (exc) {
      if (signal.aborted) {
        if (!partial) {
          setMessages(previous);
          setDraft((current) => current || content);
        }
        if (partial)
          setMessages([...previous, pending, { id: "stopped", role: "assistant", content: partial }]);
        setError("已停止接收回答。已发出的请求可能仍会完成，可从最近对话查看。");
      } else {
        if (!partial) {
          setMessages(previous);
          setDraft((current) => current || content);
        }
        setError(
          exc instanceof Error && !(exc instanceof TypeError || exc instanceof SyntaxError)
            ? exc.message
            : "连接中断，请检查网络后重试。",
        );
      }
    } finally {
      request.current = null;
      setBusy(false);
      setProgress("");
    }
  }
  async function copy(item: Message) {
    try {
      await navigator.clipboard.writeText(item.content.replaceAll("**", ""));
      setCopied(item.id);
      setTimeout(() => setCopied(""), 1800);
    } catch {
      setError("浏览器未允许复制，请选中回答后复制。");
    }
  }
  const prompts = customer ? personal : starters;
  const name = customers.find((c) => c.customer_id === customer)?.customer_name;
  return (
    <div className={s.workspace}>
      <aside className={s.history} data-open={history}>
        <button className={s.new} disabled={loading || busy} onClick={() => fresh()}>
          <PenSquare size={17} />
          新对话
        </button>
        <div className={s.caption}>
          最近对话
          <button aria-label="收起历史" onClick={() => setHistory(false)}>
            <X size={17} />
          </button>
        </div>
        <div className={s.list}>
          {!sessions.length && !loading && <p>发送问题后，对话会保存在这里。</p>}
          {sessions.map((x) => (
            <button
              key={x.session_id}
              disabled={busy || loading}
              aria-current={active?.session_id === x.session_id}
              onClick={() => open(x)}
            >
              <MessageCircle size={15} />
              <span>{x.title === "统一 Agent 对话" ? "经营咨询" : x.title}</span>
            </button>
          ))}
        </div>
      </aside>
      <section className={s.chat}>
        <header className={s.header}>
          <button className={s.mobile} onClick={() => setHistory(true)} aria-label="最近对话">
            <History size={19} />
          </button>
          <h1>{name ? name + " · " : ""}AI 助手</h1>
          <button className={s.mobile} disabled={loading || busy} aria-label="新对话" onClick={() => fresh()}>
            <PenSquare size={18} />
          </button>
          {active && (
            <button disabled={loading || busy} onClick={close}>
              关闭对话
            </button>
          )}
        </header>
        <div
          className={s.feed}
          ref={feed}
          onScroll={(e) => {
            const el = e.currentTarget;
            pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
          }}
        >
          <div className={s.inner} role="log" aria-label="对话内容">
            {loading ? (
              <p>正在打开对话…</p>
            ) : (
              !messages.length && (
                <div className={s.welcome}>
                  <span className={s.star}>
                    <Sparkles size={28} />
                  </span>
                  <h2 className="ai-title">{name ? "想进一步了解这位客户吗？" : "今天想了解什么？"}</h2>
                  <p>
                    {name
                      ? "可以聊聊风险变化，或一起准备下一次回访。"
                      : "查经营数据、分析客户风险，或准备跟进计划。"}
                  </p>
                  <div className={s.options}>
                    {prompts.map((q) => (
                      <button key={q} disabled={busy} onClick={() => send(q)}>
                        {q}
                      </button>
                    ))}
                  </div>
                </div>
              )
            )}
            {messages.map((m, i) =>
              m.role === "user" ? (
                <div key={m.id} className={s.user}>
                  {m.content}
                </div>
              ) : (
                <article key={m.id} className={s.reply}>
                  <div className={s.by}>
                    <span className={s.star}>
                      <Sparkles size={15} />
                    </span>
                    InsightPilot
                  </div>
                  <div className={s.markdown}>
                    {/* 不渲染原始 HTML、外部图片或模型生成的链接。 */}
                    <Markdown
                      remarkPlugins={[remarkGfm]}
                      skipHtml
                      disallowedElements={["img", "a"]}
                      unwrapDisallowed
                    >
                      {m.content}
                    </Markdown>
                  </div>
                  {m.id !== "stream" && (
                    <div className={s.actions}>
                      <button onClick={() => copy(m)} aria-label="复制回答">
                        {copied === m.id ? (
                          <>
                            <Check size={15} />
                            已复制
                          </>
                        ) : (
                          <Copy size={15} />
                        )}
                      </button>
                      {m === last && m.retry && messages[i - 1]?.role === "user" && (
                        <button disabled={busy} onClick={() => send(messages[i - 1].content)}>
                          <RotateCcw size={14} />
                          重新生成
                        </button>
                      )}
                      {m.approval && <Link href="/approvals">查看审批</Link>}
                    </div>
                  )}
                  {m === last && !busy && (
                    <div className={s.options}>
                      {m.suggestions?.map((q) => (
                        <button key={q} onClick={() => send(q)}>
                          {q}
                        </button>
                      ))}
                      {customer && !m.approval && !m.suggestions?.length && (
                        <button onClick={() => send(personal[2])}>生成跟进计划</button>
                      )}
                    </div>
                  )}
                </article>
              ),
            )}
            {progress && (
              <p className={s.progress} role="status">
                {progress}…
              </p>
            )}
          </div>
        </div>
        <footer className={s.bottom}>
          {error && (
            <div role="alert">
              {error}
              <button aria-label="关闭提示" onClick={() => setError("")}>
                <X size={14} />
              </button>
            </div>
          )}
          {confirm ? (
            <div className={s.confirm}>
              <strong>确认将上一条回复中的建议提交给主管审批？</strong>
              <button onClick={() => setConfirm(null)}>取消</button>
              <button className={s.new} onClick={() => send(confirm.text, confirm.id)}>
                确认提交
              </button>
            </div>
          ) : (
            <div className={s.composer}>
              <textarea
                rows={1}
                maxLength={4000}
                aria-label="输入问题"
                ref={input}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="问我一个经营问题…"
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                    e.preventDefault();
                    void send(draft);
                  }
                }}
              />
              <div className={s.controls}>
                <label>
                  <UserRound size={15} />
                  <select
                    aria-label="关联客户"
                    title="切换客户将开启新对话"
                    disabled={loading || busy}
                    value={customer}
                    onChange={(e) => {
                      const value = e.target.value;
                      fresh(value);
                      setDraft(draft);
                    }}
                  >
                    <option value="">全部客户</option>
                    {customers.map((c) => (
                      <option key={c.customer_id} value={c.customer_id}>
                        {c.customer_name}
                      </option>
                    ))}
                  </select>
                </label>
                <small>Shift + Enter 换行</small>
                {busy ? (
                  <button className={s.send} aria-label="停止生成" onClick={() => request.current?.abort()}>
                    <Square fill="currentColor" size={14} />
                  </button>
                ) : (
                  <button
                    className={s.send}
                    disabled={!draft.trim() || loading}
                    aria-label="发送"
                    onClick={() => send(draft)}
                  >
                    <ArrowUp size={21} />
                  </button>
                )}
              </div>
            </div>
          )}
        </footer>
      </section>
    </div>
  );
}

export default function AgentChatPage() {
  return (
    <AppShell>
      <Suspense fallback={<p>正在打开助手…</p>}>
        <Conversation />
      </Suspense>
    </AppShell>
  );
}
