"""离线回归与可选在线评测。在线 SQL 仅在无业务数据的内存测试库比较结果。"""
import argparse
import json
import math
from pathlib import Path
import sqlite3
from statistics import mean

from app.core.config import settings
from app.modules.agent.intent_router import route_intent
from app.modules.agent.platform.tool_router import route_agent_chat_tool
from app.modules.memory.service import _score_atomic_memory_hit, _extract_query_terms
from app.modules.nl2sql.service import generate_sql
from app.modules.nl2sql.sql_validator import validate_sql
from app.modules.rag.retrieval_service import rank_hits, search_knowledge
from app.modules.rag.schemas import RagHit

CORPUS = Path(__file__).resolve().parents[2] / "docs" / "insightpilot_rag_docs"
ROUTES = {
    "data_query": ("data.query_sql", ["统计本月客户总数", "查询有多少条待审批记录", "统计本月销售排行", "本月新增几个客户",
                                       "查询高风险客户总数", "本月有多少商机", "查询任务总数", "统计本月成交数据"]),
    "business_analysis": ("data.analyze_business", ["分析转化率下降原因", "经营分析有哪些异常指标", "业绩下滑的原因",
                                                   "为什么收入下降", "分析收入增长趋势", "经营分析和业绩归因", "转化率异常", "分析负责人转化率"]),
    "follow_up_strategy": ("followup.plan_strategy", ["建议下一次跟进策略", "制定回访策略", "设计沟通策略", "给我一段回访话术",
                                                     "怎么跟进", "生成跟进计划", "下周触达策略", "跟进话术怎么写"]),
}
MEMORIES = ["报价金额", "交付日期", "付款条件", "项目预算", "合同期限", "采购负责人", "验收标准", "部署方式", "决策流程", "培训安排"]
STATUSES = {"待处理": "pending", "进行中": "in_progress", "已取消": "cancelled", "已完成": "completed", "全部": None}


def rag_metrics(rows, live):
    ranks = []
    for target in rows:
        if live:
            # 在线数据必须事先入库；与离线留一法分开记录。
            hits = search_knowledge("demo_tenant", "evaluation", target["question"], top_k=5).hits
        else:
            candidates = [RagHit(source_type="qa", doc_id=r["doc_id"], section_id=r["section_id"],
                                 text=r["question"] + r["answer"], rank_no=i)
                          for i, r in enumerate(rows) if r["id"] != target["id"]]
            hits = rank_hits(target["question"], candidates)[:5]
        ranks.append(next((i for i, hit in enumerate(hits, 1)
                           if (hit.doc_id, hit.section_id) == (target["doc_id"], target["section_id"])), 0))
    return {"count": len(rows), "recall@5": mean(bool(r) for r in ranks),
            "mrr@5": mean(1/r if r else 0 for r in ranks),
            "ndcg@5": mean(1/math.log2(r+1) if r else 0 for r in ranks)}


def routing():
    pairs, actions = [], []
    for label, (tool, questions) in ROUTES.items():
        for question in questions:
            prediction = route_intent(question).intent
            pairs.append((label, prediction))
            choice = route_agent_chat_tool(intent=prediction, agent_scope="customer", has_related_customer=True,
                                           current_user={"permission_codes": ["crm:customer:read:self"]})
            actions.append(choice.allowed and choice.selected_tool == tool)
    scores = []
    for label in ROUTES:
        tp = pairs.count((label, label))
        scores.append(2*tp/sum(int(a == label)+int(b == label) for a,b in pairs))
    return {"count": len(pairs), "intent_accuracy": mean(a == b for a,b in pairs),
            "macro_f1": mean(scores), "tool_accuracy": mean(actions)}


def memory():
    correct = []
    for label in MEMORIES:
        question = f"这位客户的{label}是什么？"
        hits = [_score_atomic_memory_hit({"title": title, "content": "销售确认记录"},
                                         question=question, terms=_extract_query_terms(question)) for title in MEMORIES]
        best = max(filter(None, hits), key=lambda hit: hit["score"], default={})
        correct.append(best.get("title") == label)
    return {"count": len(correct), "top1": mean(correct)}


def sql_metrics(live):
    # 离线只测标准查询执行与预期值，模型准确率仅在显式指定在线模式时给出。
    db = sqlite3.connect(":memory:")
    db.execute("CREATE TABLE sales_task (tenant_id TEXT, status TEXT)")
    fixture = ["pending", "pending", "completed", "in_progress", "completed", "pending", "pending"]
    db.executemany("INSERT INTO sales_task VALUES (?,?)", [("demo_tenant", x) for x in fixture]+[("other","pending")])
    db.execute("PRAGMA query_only=ON")
    db.set_progress_handler(lambda: 1, 100000)
    correct, executed = [], []
    for label, status in STATUSES.items():
        for template in ["统计{}销售任务的数量", "{}的销售任务共有多少条？"]:
            sql = "SELECT COUNT(*) FROM sales_task WHERE tenant_id=:tenant_id"
            if status:
                sql += f" AND status='{status}'"
            if live:
                sql, _ = generate_sql(template.format(label), schema_text="sales_task(tenant_id, status: pending/in_progress/completed/cancelled)",
                                      tenant_id="demo_tenant", user_id="evaluation")
            try:
                if not validate_sql(sql)[0]:
                    raise ValueError("校验未通过")
                rows = db.execute(sql, {"tenant_id": "demo_tenant"}).fetchmany(2)
                executed.append(True)
                correct.append(rows == [(fixture.count(status) if status else len(fixture),)])
            except (ValueError, sqlite3.Error):
                executed.append(False)
                correct.append(False)
    db.close()
    return {"count": len(correct), "execution": mean(executed), "result_match": mean(correct)}


def evaluate(live=False):
    if live and not (settings.rag_enabled and settings.deepseek_api_key and settings.use_real_embedding
                     and (settings.dashscope_api_key or settings.aliyun_api_key)):
        raise RuntimeError("在线评测需要启用知识库、真实向量和模型配置")
    if live:
        # 当前脚本独立运行，供应商故障应直接中止在线评测。
        settings.strict_embedding = True
    rows = [json.loads(line) for line in next(CORPUS.glob("*QA*.jsonl.md")).read_text(encoding="utf-8-sig").splitlines() if line.strip()]
    return {"mode": "live" if live else "offline", "rag": rag_metrics(rows, live), "agent": routing(),
            "memory": memory(), "nl2sql_live" if live else "sql_fixture": sql_metrics(live)}


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--live", action="store_true", help="会调用付费 API 并写入评测追踪")
    result = evaluate(parser.parse_args().live)
    print(json.dumps(result, indent=2))
    # 在线和离线分别保留原始分数，CI 只用可复现的离线基线。
    if result["mode"] == "offline" and (result["rag"]["count"] < 70 or result["rag"]["recall@5"] < .65
            or result["agent"]["tool_accuracy"] < .9 or result["memory"]["top1"] < .9
            or result["sql_fixture"]["result_match"] < 1):
        raise SystemExit("离线评测未达到最低基线")
