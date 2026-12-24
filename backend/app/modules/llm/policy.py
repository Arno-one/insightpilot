"""统一模型选择、压缩与日预算。配额按 UTC 日期预留，避免并发请求同时通过。"""
from contextvars import ContextVar
from datetime import datetime, timezone
from decimal import Decimal
import json
import logging

from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError

from app.core.config import settings
from app.core.database import SessionLocal
from app.modules.llm.usage import estimate_llm_cost, extract_token_usage

identity = ContextVar("llm_identity", default=None)
logger = logging.getLogger(__name__)


def resolve_user(tenant_id, user_id):
    scope = identity.get() or {}
    if tenant_id == "system":
        return scope.get("tenant_id", tenant_id), user_id or scope.get("user_id")
    return tenant_id, user_id


def model_for(source, default="deepseek-chat"):
    # 允许本地配置统一模型，具体业务的路由优先。
    return settings.llm_routes.get(source, settings.llm_routes.get("*", default))


def price(model, usage):
    rates = settings.llm_prices.get(model, (0, 0))
    return estimate_llm_cost(prompt_tokens=usage["prompt_tokens"],
                             completion_tokens=usage["completion_tokens"],
                             input_unit_cost=Decimal(str(rates[0])),
                             output_unit_cost=Decimal(str(rates[1])))


def compact(value: str) -> str:
    """优先保留最近的历史和高排名证据；仍超长则交给原有业务降级，避免截断 JSON。"""
    if len(value) <= settings.llm_input_chars:
        return value
    payload = json.loads(value)

    def shrink(obj):
        if isinstance(obj, list):
            return [shrink(item) for item in obj]
        if not isinstance(obj, dict):
            return obj
        result = {}
        for key, item in obj.items():
            if isinstance(item, list):
                if key in {"history", "messages", "recent_messages", "follow_ups"}:
                    item = item[-4:]
                elif key in {"hits", "citations", "risk_top", "evidence"}:
                    item = item[:5]
            result[key] = shrink(item)
        return result

    return json.dumps(shrink(payload), ensure_ascii=False, separators=(",", ":"))


def change_budget(tenant_id, user_id, day, delta):
    # 租户、用户按固定次序加锁；超限异常会回滚本次所有预留。
    targets = [("tenant", settings.tenant_daily_tokens),
               ("user:" + (user_id or "system"), settings.user_daily_tokens)]
    if not delta or not any(limit for _, limit in targets):
        return
    with SessionLocal.begin() as db:
        for subject, limit in targets:
            if not limit:
                continue
            params = dict(tenant=tenant_id, subject=subject, day=day, delta=delta, cap=limit)
            db.execute(text("""
                INSERT INTO llm_daily_budget(tenant_id,subject,budget_day)
                VALUES (:tenant,:subject,:day) ON DUPLICATE KEY UPDATE used_tokens=used_tokens
            """), params)
            result = db.execute(text("""
                UPDATE llm_daily_budget SET used_tokens=GREATEST(0,used_tokens+:delta)
                WHERE tenant_id=:tenant AND subject=:subject AND budget_day=:day
                  AND (:delta < 0 OR used_tokens+:delta<=:cap)
            """), params)
            if result.rowcount != 1:
                raise RuntimeError("模型日预算不足")


def reserve_tokens(tenant_id, user_id, messages, max_tokens):
    content = "".join(message["content"] for message in messages)
    if len(content) > settings.llm_input_chars:
        raise ValueError("模型输入超过长度上限")
    output = min(max_tokens or settings.llm_max_output, settings.llm_max_output)
    # 以 UTF-8 字节数和输出上限保守估算；超时或没有 usage 时保留预留额。
    reserve = len(content.encode("utf-8")) + 128 + output
    day = datetime.now(timezone.utc).date()
    change_budget(tenant_id, user_id, day, reserve)
    return day, reserve, output


def settle_tokens(tenant_id, user_id, day, reserve, actual):
    if actual:
        try:
            change_budget(tenant_id, user_id, day, actual - reserve)
        except (SQLAlchemyError, RuntimeError):
            logger.exception("预算结算异常，保留预留记录")


def request(client, tenant_id, user_id, *, messages, model, temperature, max_tokens=None):
    # 普通请求与流式总结共用同一份预算。
    day, reserve, output = reserve_tokens(tenant_id, user_id, messages, max_tokens)
    response = client.chat.completions.create(
        model=model, messages=messages, temperature=temperature, max_tokens=output,
    )
    settle_tokens(tenant_id, user_id, day, reserve, extract_token_usage(response)["total_tokens"])
    return response
