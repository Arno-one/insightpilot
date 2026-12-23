"""只在专用测试库验证事务、租约和幂等，不运行演示库的事件。"""
from uuid import uuid4
import pytest
from sqlalchemy import text

from app.core.database import SessionLocal
from app.shared import outbox


@pytest.fixture
def event():
    tenant = "qa_" + uuid4().hex
    with SessionLocal.begin() as db:
        outbox.schedule_completion(db, {"tenant_id": tenant, "user_id": "u"},
                                   {"task_id": "task", "customer_id": "c"})
        rows = db.execute(text("SELECT id FROM task_outbox WHERE tenant_id=:t"), {"t": tenant}).scalars().all()
        assert len(rows) == 2
    try:
        yield tenant, rows[0]
    finally:
        with SessionLocal.begin() as db:
            db.execute(text("DELETE FROM task_outbox WHERE tenant_id=:t"), {"t": tenant})


def test_rollback():
    tenant = "qa_" + uuid4().hex
    with SessionLocal() as db:
        outbox.schedule_completion(db, {"tenant_id": tenant, "user_id": "u"},
                                   {"task_id": "task", "customer_id": "c"})
        db.rollback()
        assert not db.scalar(text("SELECT COUNT(*) FROM task_outbox WHERE tenant_id=:t"), {"t": tenant})


def test_expired_and_duplicate(event):
    _, key = event
    with SessionLocal.begin() as db:
        db.execute(text("UPDATE task_outbox SET state='running',token='new' WHERE id=:id"), {"id": key})
        with pytest.raises(RuntimeError):
            outbox.complete(db, (key, "old"))
        outbox.complete(db, (key, "new"))
    assert outbox.consume(key, "new") == "duplicate"


def test_failure_and_dead(event):
    _, key = event
    for count, state in [(1, "pending"), (outbox.MAX_ATTEMPTS, "dead")]:
        with SessionLocal.begin() as db:
            db.execute(text("UPDATE task_outbox SET attempts=:n,state='queued',token='a' WHERE id=:id"),
                       {"n": count, "id": key})
        outbox.fail(key, "a", ConnectionError(), "queued")
        with SessionLocal() as db:
            assert db.scalar(text("SELECT state FROM task_outbox WHERE id=:id"), {"id": key}) == state


def test_admin_retry_tenant_and_state(event):
    from fastapi import HTTPException
    from app.modules.dashboard import retry

    # 失败事件只允许所属租户重新投递一次。
    tenant, key = event
    with SessionLocal() as db:
        db.execute(text("UPDATE task_outbox SET state='dead',attempts=5 WHERE id=:id"), {"id": key})
        db.commit()
        for scope in ["other", tenant, tenant]:
            user = dict(tenant_id=scope, user_id="admin")
            if scope == tenant and db.scalar(text("SELECT state FROM task_outbox WHERE id=:id"), {"id": key}) == "dead":
                retry(key, user, db)
            else:
                with pytest.raises(HTTPException) as error:
                    retry(key, user, db)
                assert error.value.status_code == 409
        assert db.execute(text("SELECT state,attempts FROM task_outbox WHERE id=:id"), {"id": key}).one() == ("pending", 0)
