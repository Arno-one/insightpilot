"use client";

import { LayoutDashboard, FolderInput, Users, Sparkles, ChartSpline, ShieldAlert, ListChecks, ClipboardCheck, Bell, FileChartColumn, Library, Activity, HeartPulse, Settings2, PanelLeft, LogOut, Menu, X } from "lucide-react";
import { Brand, ThemeButton } from "./Appearance";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";

import { clearSession, CurrentUser, fetchCurrentUser, getDefaultRoute, getStoredUser, hasAnyPermission, saveStoredUser } from "@/lib/api";

type NavItem = {
  label: string;
  href: string;
  permissions: string[];
  icon: typeof Users;
  group: string;
};

const SIDEBAR_SCROLL_KEY = "insightpilot_sidebar_scroll_top";

const navItems: NavItem[] = [
  {
    label: "经营驾驶舱",
    href: "/dashboard",
    permissions: ["crm:customer:read:self"],
    icon: LayoutDashboard,
    group: "工作空间"
  },
  {
    label: "数据导入",
    href: "/imports",
    permissions: ["crm:customer:read:self"],
    icon: FolderInput,
    group: "工作空间"
  },
  {
    label: "客户工作台",
    href: "/customers",
    permissions: ["crm:customer:read:self"],
    icon: Users,
    group: "工作空间"
  },
  {
    label: "AI 助手",
    href: "/agent-chat",
    permissions: ["crm:customer:read:self"],
    icon: Sparkles,
    group: "智能助手"
  },
  {
    label: "智能问数",
    href: "/nl2sql",
    permissions: ["crm:customer:read:self"],
    icon: ChartSpline,
    group: "智能助手"
  },
  {
    label: "客户风险中心",
    href: "/risks",
    permissions: ["crm:risk:read:team", "crm:risk:read:all"],
    icon: ShieldAlert,
    group: "业务管理"
  },
  {
    label: "AI 任务审批",
    href: "/approvals",
    permissions: ["approval:review:agent_task"],
    icon: ClipboardCheck,
    group: "业务管理"
  },
  {
    label: "销售任务",
    href: "/tasks",
    permissions: ["task:read:self", "task:read:team", "task:read:all"],
    icon: ListChecks,
    group: "业务管理"
  },
  {
    label: "通知中心",
    href: "/notifications",
    permissions: ["task:read:self", "task:read:team", "task:read:all", "approval:review:agent_task"],
    icon: Bell,
    group: "业务管理"
  },
  {
    label: "经营报告",
    href: "/reports",
    permissions: ["report:read:team", "report:read:all"],
    icon: FileChartColumn,
    group: "业务管理"
  },
  {
    label: "RAG 评估",
    href: "/rag-evaluation",
    permissions: ["rag:ingest:run"],
    icon: Library,
    group: "智能助手"
  },
  {
    label: "Agent 追踪",
    href: "/agent-trace",
    permissions: ["agent:log:read"],
    icon: Activity,
    group: "系统管理"
  },
  {
    label: "系统健康",
    href: "/system/health",
    permissions: ["system:rbac:manage"],
    icon: HeartPulse,
    group: "系统管理"
  },
  {
    label: "权限管理",
    href: "/system/access-control",
    permissions: ["system:rbac:manage", "system:user_role:manage"],
    icon: Settings2,
    group: "系统管理"
  }
];

function roleLabel(roleCodes: string[] | undefined) {
  if (!roleCodes?.length) {
    return "访客";
  }

  const role = roleCodes[0];
  if (role === "owner") {
    return "老板";
  }
  if (role === "manager") {
    return "销售主管";
  }
  if (role === "salesperson") {
    return "销售员";
  }
  if (role === "admin") {
    return "系统管理员";
  }
  return role;
}

function isNavActive(pathname: string, href: string) {
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const sidebarRef = useRef<HTMLElement | null>(null);
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [open, setOpen] = useState(false);
  const [compact, setCompact] = useState(false);
  useEffect(() => {
    setCompact(localStorage.getItem("pilot-nav") === "small");
    const close = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, []);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const cachedUser = getStoredUser();
    if (!cachedUser) {
      router.replace("/login");
      return;
    }

    // 中文注释：先用本地登录态起屏，再主动向后端刷新一次，避免数据库真实姓名已更新但前端还停留在旧的 ???。
    setUser(cachedUser);
    setReady(true);

    let cancelled = false;

    async function refreshCurrentUser() {
      try {
        const response = await fetchCurrentUser();
        if (cancelled) {
          return;
        }
        setUser(response.data);
        saveStoredUser(response.data);
      } catch {
        if (cancelled) {
          return;
        }
      }
    }

    refreshCurrentUser();

    return () => {
      cancelled = true;
    };
  }, [router]);

  // 中文注释：导航仍然由权限控制，保证演示态和真实接口权限校验保持一致。
  const visibleNav = useMemo(() => navItems.filter((item) => hasAnyPermission(user, item.permissions)), [user]);
  const currentSection = visibleNav.find((item) => isNavActive(pathname, item.href)) || visibleNav[0] || navItems[0];

  useEffect(() => {
    if (!ready || !user || !visibleNav.length) {
      return;
    }
    if (!visibleNav.some((item) => isNavActive(pathname, item.href))) {
      router.replace(getDefaultRoute(user));
    }
  }, [pathname, ready, router, user, visibleNav]);

  useEffect(() => {
    if (!ready || typeof window === "undefined" || !sidebarRef.current) {
      return;
    }
    // 中文注释：记住左侧导航自己的滚动位置，切模块时只刷新右侧工作区，不把导航强行拉回顶部。
    const raw = window.sessionStorage.getItem(SIDEBAR_SCROLL_KEY);
    if (!raw) {
      return;
    }
    const scrollTop = Number(raw);
    if (Number.isNaN(scrollTop)) {
      return;
    }
    requestAnimationFrame(() => {
      if (sidebarRef.current) {
        sidebarRef.current.scrollTop = scrollTop;
      }
    });
  }, [ready, pathname]);

  function handleSidebarScroll() {
    if (typeof window === "undefined" || !sidebarRef.current) {
      return;
    }
    window.sessionStorage.setItem(SIDEBAR_SCROLL_KEY, String(sidebarRef.current.scrollTop));
  }

  function handleLogout() {
    clearSession();
    router.replace("/login");
  }

  if (!ready) {
    return <main className="loading-page" role="status"><Brand /><span>正在加载工作空间…</span></main>;
  }

  return (
    <div className={`pilot ${compact ? "compact" : ""} ${open ? "menu-open" : ""}`}>
      {open && <button aria-label="关闭导航" className="scrim" onClick={() => setOpen(false)} />}
      <aside className="rail">
        <div className="rail-brand"><Brand /><button className="icon-control mobile" aria-label="收起菜单" onClick={() => setOpen(false)}><X size={18}/></button></div>
        <nav ref={sidebarRef} onScroll={handleSidebarScroll} aria-label="主导航">
          {/* 先按角色过滤，再隐藏没有可见入口的分组。 */}
          {["工作空间", "智能助手", "业务管理", "系统管理"].map(group => {
            const links = visibleNav.filter(item => item.group === group);
            return links.length ? <section key={group}>
              <small>{group}</small>
              {links.map(({href, label, icon: Icon}) => (
                <Link key={href} href={href} aria-current={isNavActive(pathname, href) ? "page" : undefined}
                  aria-label={label} title={label} onClick={() => setOpen(false)}>
                  <Icon size={18} strokeWidth={1.8} /><span>{label}</span>
                </Link>
              ))}
            </section> : null;
          })}
        </nav>
        <div className="profile">
          <b>{user?.real_name.slice(0, 1)}</b>
          <div><strong>{user?.real_name}</strong><small>{roleLabel(user?.role_codes)}</small></div>
          <button className="icon-control" aria-label="退出登录" title="退出登录" onClick={handleLogout}><LogOut size={17}/></button>
        </div>
      </aside>
      <main className="stage">
        <header className="toolbar">
          <button className="icon-control desktop" aria-label="折叠或展开导航" aria-expanded={!compact} onClick={() => {
            localStorage.setItem("pilot-nav", compact ? "full" : "small");
            setCompact(!compact);
          }}><PanelLeft size={18}/></button>
          <button className="icon-control mobile" aria-label="打开导航" aria-expanded={open} onClick={() => setOpen(true)}><Menu size={20}/></button>
          <span>{currentSection.group}　/</span><strong>{currentSection.label}</strong>
          <div className="tools">
            {visibleNav.some(n => n.href === "/notifications") && <Link className="icon-control" aria-label="通知中心" href="/notifications"><Bell size={18}/></Link>}
            <ThemeButton />
          </div>
        </header>
        <div className="page-content">{children}</div>
      </main>
    </div>
  );
}
