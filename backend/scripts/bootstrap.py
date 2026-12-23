"""唯一初始化入口。先迁移，再按显式开关向专用库写演示数据。"""
import argparse
from pathlib import Path

from alembic import command
from alembic.config import Config
from pymysql.constants import CLIENT
import pymysql

from app.core.config import settings


def bootstrap(demo=False):
    if demo and (settings.app_env == "production" or not settings.mysql_database.startswith(
            ("pilot_demo", "pilot_ci_", "pilot_release_"))):
        raise RuntimeError("演示数据只能导入命名为 pilot_demo* 或独立测试库的非生产数据库")
    command.upgrade(Config("alembic.ini"), "head")
    if demo:
        sql = Path("scripts/seed_demo_data.sql").read_text(encoding="utf-8")
        # 脚本来自随版本发布的固定资源，使用客户端多语句支持，保留文本中的分号。
        with pymysql.connect(host=settings.mysql_host, port=settings.mysql_port, user=settings.mysql_user,
                             password=settings.mysql_password, database=settings.mysql_database,
                             charset="utf8mb4", client_flag=CLIENT.MULTI_STATEMENTS) as db:
            with db.cursor() as cursor:
                cursor.execute(sql)
                while cursor.nextset():
                    pass
            db.commit()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--demo", action="store_true")
    bootstrap(parser.parse_args().demo)
