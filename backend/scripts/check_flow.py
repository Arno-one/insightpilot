"""仅用于新建的独立测试库，验证审批、完成、消费和重复提交。"""
import argparse
import time

from fastapi.testclient import TestClient
from sqlalchemy import text

from app.core.config import settings
from app.core.database import SessionLocal
from app.main import app
from app.shared.outbox import dispatch


def verify(use_rq=False):
    if not settings.mysql_database.startswith(("pilot_release_", "pilot_ci_")):
        raise RuntimeError("请指定独立测试库 pilot_ci_*")
    if settings.smtp_host or settings.deepseek_api_key or settings.rag_enabled:
        raise RuntimeError("离线测试禁止 SMTP、外部模型及向量检索")
    client = TestClient(app)
    login = client.post("/api/auth/login", json={"username": "manager", "password": "Manager@123456"})
    client.headers["Authorization"] = "Bearer " + login.raise_for_status().json()["data"]["token"]
    resp = client.post("/api/approvals/appr_001/approve").raise_for_status()
    task_id = resp.json()["data"]["task_id"]
    url = f"/api/tasks/{task_id}/status"
    for _ in range(2):
        client.patch(url, json={"status": "completed", "result_note": "测试跟进"}).raise_for_status()
    query = text("SELECT kind,state,attempts FROM task_outbox WHERE task_id=:key")
    if not use_rq:
        dispatch(local=True)
    for _ in range(45):
        with SessionLocal() as db:
            rows = db.execute(query, {"key": task_id}).all()
        if sorted(rows) == [("report","done",1), ("risk","done",1)]:
            break
        time.sleep(1)
    else:
        raise AssertionError(rows)
    response = client.get("/api/dashboard/overview").raise_for_status().json()["data"]
    assert response["reports"]["report_id"] != "report_001"
    assert response["risks"]["total"] > 0
    print("审批、重复完成、两条事件、风险重算和日报刷新通过")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--rq", action="store_true", help="由外部投递进程和 RQ 消费")
    verify(parser.parse_args().rq)
