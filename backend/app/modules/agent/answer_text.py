"""把问数结果变成面向销售的回答。统计值只取自结果单元格。"""

import re

UNAVAILABLE = "暂时没能查到可靠的结果。请换个说法，或稍后再试。"
LABELS = {
    "customer_name": "客户",
    "owner_name": "负责人",
    "owner_user_name": "负责人",
    "real_name": "姓名",
    "risk_level": "风险等级",
    "risk_reason": "风险原因",
    "risk_summary": "风险摘要",
    "summary": "摘要",
    "suggestion": "建议",
    "reason": "原因",
    "last_follow_up_at": "最近跟进",
    "created_at": "记录时间",
    "status": "状态",
    "task_title": "任务",
    "title": "标题",
    "amount": "金额",
    "deal_name": "商机",
    "total_amount": "总金额",
    "open_deal_amount": "开放商机金额",
    "customer_count": "客户数",
    "high_risk_customer_count": "高风险客户数",
    "task_count": "任务数",
    "count": "数量",
    "llm_reason": "风险原因",
    "llm_suggestion": "建议",
    "risk_score": "风险评分",
    "label": "名称",
    "priority": "优先级",
    "next_follow_up_at": "下次跟进",
}
VALUES = {
    "high": "高",
    "medium": "中",
    "low": "低",
    "pending": "待处理",
    "completed": "已完成",
    "in_progress": "进行中",
    "cancelled": "已取消",
}


def _cell(value):
    if value is None:
        return "暂无记录"
    s = str(value).replace("\n", " ").replace("|", "｜")[:120]
    return VALUES.get(s, s)


def describe(question, result):
    if result.get("error"):
        return UNAVAILABLE
    data = result.get("result") or {}
    rows = data.get("rows") or []
    if not rows:
        return "没有找到符合这些条件的记录。可以试试扩大时间范围。"
    columns = [
        k for k in rows[0] if not k.lower().endswith(("_id", "_json")) and k != "id"
    ]
    if not columns:
        return "这些记录没有可展示的业务信息。可以试试查询客户名称或最近跟进时间。"
    key = columns[0]
    if len(columns) == 1 and len(rows) == 1 and rows[0][key] is None:
        return "目前没有足够的数据来计算这个指标。"
    if len(columns) == 1 and len(rows) == 1:
        value = rows[0][key]
        period = next(
            (
                x
                for x in ("本月", "上月", "本周", "上周", "今天", "昨天", "今年")
                if x in question
            ),
            "",
        )
        number = f"**{_cell(value)}**"
        # 金额、评分也可能是整数，不能把它们误读成客户数。
        is_count = "count" in key.lower() or key.endswith(
            ("数", "数量", "人数", "总计", "几位")
        )
        if re.fullmatch(r"\d+", str(value)) and is_count:
            if "高风险" in question or "high_risk" in key or "高风险" in key:
                if "客户" in question or "customer" in key or "客户" in key:
                    if not int(value):
                        return f"{period}没有客户被识别为高风险。"
                    return f"{period}共有 **{value} 位客户** 被识别为高风险。"
            for word, unit in [
                ("审批", "项"),
                ("任务", "项"),
                ("客户", "位"),
                ("商机", "个"),
            ]:
                if word in question:
                    qualifier = next(
                        (
                            x
                            for x in (
                                "待处理",
                                "待办",
                                "已完成",
                                "待审批",
                                "中风险",
                                "低风险",
                                "新增",
                            )
                            if x in question
                        ),
                        "",
                    )
                    subject = (
                        qualifier if qualifier.endswith(word) else qualifier + word
                    )
                    return f"{period}共有 **{value} {unit}**{subject}。"
        if key not in ("customer_name", "label") and "客户名" not in key:
            label = LABELS.get(key, key if re.search("[一-龥]", key) else "查询结果")
            return f"{period}{label}为 {number}。"
    # 保留顺序并合并重复客户名，避免同一客户的多次快照被当成多位客户。
    if len(columns) == 1 and (key == "customer_name" or "客户名" in key):
        names = list(dict.fromkeys(_cell(r[key]) for r in rows if r.get(key)))
        if names:
            prefix = (
                "符合条件的客户有"
                if len(names) <= 10
                else "先列出其中的客户（前 10 位）"
            )
            return prefix + "、".join(f"**{n}**" for n in names[:10]) + "。"
    # 客户和原因成对出现时直接列出，避免把长段落塞进横向表格。
    name = next(
        (k for k in columns if k in ("customer_name", "客户", "客户名称", "客户名")),
        None,
    )
    reason = next(
        (k for k in columns if k in ("llm_reason", "risk_reason", "风险原因", "原因")),
        None,
    )
    if name and reason and len(columns) == 2:
        return "这些客户的风险记录如下。" + "".join(
            f"\n\n- **{_cell(r[name])}**　{_cell(r[reason])}" for r in rows[:10]
        )
    columns = columns[:6]
    labels = [
        LABELS.get(
            k, k if re.search("[一-龥]", k) else "明细" + (str(i + 1) if i else "")
        )
        for i, k in enumerate(columns)
    ]
    if len(rows) == 1:
        return (
            "，".join(
                f"{label}为 **{_cell(rows[0][k])}**"
                for label, k in zip(labels, columns)
            )
            + "。"
        )
    lines = [
        "以下是符合条件的记录" + ("（前 10 条）" if len(rows) > 10 else "") + "。",
        "",
        "| " + " | ".join(labels) + " |",
        "|" + "---|" * len(columns),
    ]
    lines.extend(
        "| " + " | ".join(_cell(row.get(k)) for k in columns) + " |"
        for row in rows[:10]
    )
    return "\n".join(lines)
