import { redirect } from "next/navigation";

// 旧收藏链接仍可访问，所有问数统一进入助手。
export default function LegacyQueryPage() {
  redirect("/agent-chat");
}
