"""新版聊天使用业务回答，旧追踪接口仍保留原始上下文。"""

import json

from fastapi.testclient import TestClient

from app.main import app
from app.modules.agent import conversation, nl2sql_tool
from app.modules.agent.answer_text import describe, UNAVAILABLE
from app.core.config import settings
from tests.test_agent_chat_api_v1 import _build_headers, _cleanup_agent_chat_sessions


def test_scalar_and_empty_results():
    question = "本月高风险客户有多少？"

    def result(n):
        return describe(
            question, {"result": {"rows": [{"high_risk_customer_count": n}]}}
        )

    assert result(3) == "本月共有 **3 位客户** 被识别为高风险。"
    assert "没有客户" in result(0)
    assert "足够的数据" in result(None)
    assert "没有找到" in describe(question, {"result": {"rows": []}})
    assert describe(question, {"error": "SQL error"}) == UNAVAILABLE
    assert "位客户" not in describe(
        "有多少客户金额", {"result": {"rows": [{"总金额": 4200}]}}
    )


def test_legacy_message(monkeypatch):
    # 旧格式按原查询审计还原，不重新执行，也不输出内部编号。
    monkeypatch.setattr(
        conversation,
        "get_query_audit",
        lambda *a, **k: {
            "execution_summary_json": {"rows": [{"high_risk_customer_count": 3}]}
        },
    )
    msg = {
        "role": "assistant",
        "intent": "data_query",
        "message_id": "m",
        "content": "查询完成，返回 1 行数据。 high_risk_customer_count --- 3",
        "metadata_json": {"runtime_handler": "data.query_sql", "query_id": "hidden"},
    }
    visible = conversation.view(
        None, {"tenant_id": "t", "user_id": "u"}, msg, "本月高风险客户有多少？"
    )
    assert "3 位客户" in visible["content"] and "hidden" not in str(visible)


def test_stream_followup_and_history(monkeypatch):
    client = TestClient(app)
    headers, tenant, _ = _build_headers(client)
    root = "/api/agent/chat/sessions"
    sid = client.post(root, headers=headers, json={"title": "业务对话回归"}).json()[
        "data"
    ]["session_id"]
    url = f"{root}/{sid}/answers"
    calls = []

    def query(*args, question, context_payload, **kwargs):
        calls.append(context_payload)
        rows = (
            [{"high_risk_customer_count": 3}]
            if len(calls) == 1
            else [{"customer_name": "示例企业", "llm_reason": "报价后尚未回复"}]
        )
        data = {"sql": "SELECT internal", "result": {"rows": rows, "row_count": 1}}
        return dict(
            reply=describe(question, data),
            nl2sql=data,
            query_id="query",
            nl2sql_session_id="session",
            row_count=1,
            is_cached=False,
            error=None,
        )

    monkeypatch.setattr(nl2sql_tool, "run_nl2sql_tool", query)
    monkeypatch.setattr(settings, "deepseek_api_key", "offline-test")
    monkeypatch.setattr(
        conversation, "summary_stream", lambda *_: iter(["\n\n建议安排回访。"])
    )
    try:
        for question in ["本月高风险客户有多少？", "这些客户的风险原因分别是什么？"]:
            response = client.post(url, headers=headers, json={"content": question})
            assert response.status_code == 200
            assert "SELECT internal" not in response.text
            packets = [json.loads(line) for line in response.text.splitlines()]
            assert packets[-1]["done"]["content"] == "".join(
                p.get("delta", "") for p in packets
            )
        assert len(calls) == 2 and calls[-1]["sql"] == "SELECT internal"
        assert "建议安排回访" in packets[-1]["done"]["content"]
        history = client.get(url, headers=headers).json()["data"]
        assert len(history) == 4 and history[-1] == packets[-1]["done"]
        assert (
            client.post(url, headers=headers, json={"content": "提交审批"}).status_code
            == 409
        )
    finally:
        _cleanup_agent_chat_sessions(tenant, [sid])


def test_truncated_query_not_executed(monkeypatch):
    from types import SimpleNamespace
    from app.modules.nl2sql import service

    # 截断位置恰好是合法查询也不能执行，必须保留完整业务范围。
    monkeypatch.setattr(settings, "deepseek_api_key", "offline-test")
    monkeypatch.setattr(service, "OpenAI", lambda **kwargs: None)
    monkeypatch.setattr(service, "record_llm_call", lambda **kwargs: None)
    choice = SimpleNamespace(
        finish_reason="length",
        message=SimpleNamespace(content="SELECT tenant_id FROM sales_task"),
    )
    monkeypatch.setattr(
        service.policy,
        "request",
        lambda *args, **kwargs: SimpleNamespace(choices=[choice]),
    )
    sql, _ = service.generate_sql(
        "【当前追问】分别是哪几个？", schema_text="sales_task(tenant_id)"
    )
    assert sql == "UNSUPPORTED"


def test_failed_followup_keeps_last_success():
    from app.modules.agent.router import _load_latest_data_query_context

    history = [
        {"role": "user", "content": "本月高风险客户有多少？"},
        {
            "role": "assistant",
            "metadata_json": {
                "runtime_handler": "data.query_sql",
                "sql": "上次完整查询",
            },
        },
        {"role": "user", "content": "有哪些？"},
        {
            "role": "assistant",
            "metadata_json": {
                "runtime_handler": "data.query_sql",
                "sql": "残缺查询",
                "error": "超时",
            },
        },
    ]
    assert _load_latest_data_query_context(history)["sql"] == "上次完整查询"
