"use client";

import { Moon, Sun, Navigation } from "lucide-react";

// 主题属性由根布局在首屏绘制前恢复，切页时无需重置。
export function ThemeButton() {
  function toggle() {
    const root = document.documentElement;
    root.dataset.theme = root.dataset.theme === "dark" ? "light" : "dark";
    try { localStorage.setItem("pilot-theme", root.dataset.theme); } catch { /* 隐私模式仅在当前页生效 */ }
  }
  return <button type="button" className="icon-control theme-switch" aria-label="切换浅色与深色模式" title="切换外观" onClick={toggle}>
    <Moon size={18} /><Sun size={18} />
  </button>;
}

export function Brand() {
  return <span className="pilot-brand"><span><Navigation size={21} fill="white" /></span>InsightPilot</span>;
}

// 用叠加的贝塞尔曲线绘制可缩放的彩色丝带。
export function Aurora() {
  return <svg className="aurora" viewBox="0 0 800 300" preserveAspectRatio="none" aria-hidden="true">
    <defs>
      <linearGradient id="silk">
        <stop stopColor="#459cff" stopOpacity="0"/><stop offset=".28" stopColor="#39baff"/>
        <stop offset=".54" stopColor="#5961ff"/><stop offset=".76" stopColor="#be60ff"/><stop offset="1" stopColor="#ff9675"/>
      </linearGradient>
    </defs>
    {Array.from({length: 92}, (_, i) => (
      <path key={i} fill="none" stroke="url(#silk)" strokeWidth="1.7" opacity={0.25 + i / 220}
        d={`M0 ${270-i} C250 ${330-i*4} 290 ${-160+i*6} 490 ${108+i} S710 ${340-i*5} 845 ${-10+i*2}`} />
    ))}
  </svg>;
}
