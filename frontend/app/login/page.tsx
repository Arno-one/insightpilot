"use client";

import { Aurora, Brand, ThemeButton } from "@/components/layout/Appearance";
import { useRouter } from "next/navigation";
import { FormEvent, useState } from "react";

import { getDefaultRoute, login, saveSession } from "@/lib/api";

// 生产构建关闭演示账号及自动填充。
const demo = process.env.NEXT_PUBLIC_DEMO !== "false";
const demoAccounts = demo ? [
  { label: "系统管理席位", username: "admin", password: "Admin@123456", note: "维护角色权限开关与用户角色分配。" },
  { label: "老板席位", username: "owner", password: "Owner@123456", note: "查看经营全景、日报与全局风险。" },
  { label: "主管席位", username: "manager", password: "Manager@123456", note: "审批 AI 任务并调度销售执行。" },
  { label: "销售席位", username: "sales01", password: "Sales@123456", note: "跟进自己的任务与客户动作。" }
] : [];

export default function LoginPage() {
  const router = useRouter();
  const [username, setUsername] = useState(demo ? "manager" : "");
  const [password, setPassword] = useState(demo ? "Manager@123456" : "");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  // 中文注释：登录成功后直接根据权限跳到默认工作台，避免 admin 先落到无权限页面。
  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      const response = await login(username, password);
      saveSession(response.data);
      router.replace(getDefaultRoute(response.data.user));
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : "登录失败，请检查账号、密码或后端服务。");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="signin">
      <header><Brand /><ThemeButton /></header>
      <Aurora />
      <section className="auth-card">
          <h1>欢迎回来</h1>
          <p>登录你的 InsightPilot 工作空间</p>
          <form className="login-form" onSubmit={handleSubmit}>
            <div className="login-field">
              <label htmlFor="username">账号</label>
              <input id="username" name="username" onChange={(event) => setUsername(event.target.value)} value={username} />
            </div>
            <div className="login-field">
              <label htmlFor="password">密码</label>
              <input
                id="password"
                name="password"
                onChange={(event) => setPassword(event.target.value)}
                type="password"
                value={password}
              />
            </div>
            {error ? <p className="form-error">{error}</p> : null}
            <button className="button" disabled={submitting} type="submit">
              {submitting ? "正在登录…" : "进入工作台"}
            </button>
          </form>

          {/* 演示账号只填入表单，保留登录确认。 */}
          {demo && <small>快速选择演示账号</small>}
          <div className="demo-accounts">
            {demoAccounts.map((account) => (
              <button
                title={account.note} aria-pressed={username === account.username}
                key={account.username}
                onClick={() => {
                  setUsername(account.username);
                  setPassword(account.password);
                }}
                type="button"
              >
                {account.label.replace("席位", "")}
              </button>
            ))}
          </div>
      </section>
    </main>
  );
}
