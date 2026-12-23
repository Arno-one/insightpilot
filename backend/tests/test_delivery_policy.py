"""预算隔离、权限、聚合结果与分页回归。"""
from datetime import date
from decimal import Decimal
from uuid import uuid4
from sqlalchemy import text
import pytest
from app.core.config import settings
from app.core.database import SessionLocal
from app.modules.llm import policy
from app.modules.dashboard import overview


def test_budget(monkeypatch):
    tenant = "budget_" + uuid4().hex
    monkeypatch.setattr(settings, "tenant_daily_tokens", 90)
    monkeypatch.setattr(settings, "user_daily_tokens", 60)
    try:
        def spend(user, amount):
            policy.change_budget(tenant, user, date.today(), amount)
        spend("a", 50)
        with pytest.raises(RuntimeError):
            spend("a", 12)
        spend("b", 40)
        with pytest.raises(RuntimeError):
            spend("b", 1)
        spend("a", -10)
        spend("b", 10)
    finally:
        with SessionLocal.begin() as db:
            db.execute(text("DELETE FROM llm_daily_budget WHERE tenant_id=:t"), {"t": tenant})


def test_route_price_and_compression(monkeypatch):
    monkeypatch.setattr(settings, "llm_routes", {"RiskAdvice": "fast"})
    monkeypatch.setattr(settings, "llm_prices", {"fast": (0.01, 0.02)})
    assert policy.model_for("RiskAdvice") == "fast"
    assert policy.price("fast", dict(prompt_tokens=500, completion_tokens=250)) == Decimal("0.01")
    monkeypatch.setattr(settings, "llm_input_chars", 20)
    assert policy.compact('{"history":[1,2,3,4,5]}') == '{"history":[2,3,4,5]}'


def test_dashboard_scope():
    # 同一用户权限变更后不能复用其他角色的缓存。
    with SessionLocal() as db:
        user = dict(tenant_id="demo_tenant", user_id="u_sales_001", permission_codes=["task:read:team"])
        assert "active" in overview(user=user, db=db)["data"]["tasks"]
        user["permission_codes"] = []
        assert all(x.get("status") == "无权限" for x in overview(user=user, db=db)["data"].values())
        user.update(tenant_id="qa_" + uuid4().hex, permission_codes=["task:read:self"])
        assert overview(user=user, db=db)["data"]["tasks"]["active"] == 0


@pytest.mark.parametrize("timeout", [True, False])
def test_model_reservation(monkeypatch, timeout):
    from unittest.mock import Mock

    # 超时可能已经产生费用，只有收到明确用量时才退回差额。
    changes = []
    monkeypatch.setattr(policy, "change_budget", lambda *args: changes.append(args[-1]))
    client = Mock()
    create = client.chat.completions.create
    create.return_value.usage = {"total_tokens": 20}
    if timeout:
        create.side_effect = TimeoutError
    def call():
        return policy.request(client, "t", "u", messages=[{"content": "问"}], model="test",
                              temperature=0, max_tokens=64)
    if timeout:
        with pytest.raises(TimeoutError):
            call()
        assert changes == [195]
    else:
        call()
        assert changes == [195, -175]
    create.assert_called_once()


def test_partial_dashboard_failure():
    from unittest.mock import Mock
    from sqlalchemy.exc import SQLAlchemyError

    # 风险统计失败时，审批仍可独立返回。
    db = Mock()
    approvals = Mock()
    approvals.mappings.return_value.first.return_value = {"pending": 2}
    db.execute.side_effect = [SQLAlchemyError(), approvals]
    user = dict(tenant_id=uuid4().hex, user_id="manager",
                permission_codes=["crm:risk:read:all", "approval:review:agent_task"])
    data = overview(user=user, db=db)["data"]
    assert data["risks"] == {"status": "加载失败"}
    assert data["approvals"] == {"pending": 2}
    db.rollback.assert_called_once()
