"""本机对照实验。并发读取旧版四个接口，对比聚合接口；绝不打印登录凭据。"""
import argparse
from concurrent.futures import ThreadPoolExecutor
import json
from math import ceil
from time import perf_counter

import httpx


def stats(values):
    return {f"p{p}_ms": round(sorted(values)[ceil(len(values)*p/100)-1], 2)
            for p in (50, 95, 99)}


def run(url, rounds):
    paths = ["/risk/snapshots", "/approvals", "/tasks", "/reports"]
    samples = {"parallel_lists": [], "overview": []}
    sizes = {}
    with httpx.Client(base_url=url + "/api/", timeout=20, trust_env=False) as client, ThreadPoolExecutor(4) as pool:
        login = client.post("/auth/login", json={"username": "manager", "password": "Manager@123456"})
        client.headers["Authorization"] = "Bearer " + login.raise_for_status().json()["data"]["token"]
        for i in range(rounds + 2):
            # 交替测试，排除前两次预热，统计完整页面请求耗时。
            for key in list(samples)[::1 if i % 2 else -1]:
                start = perf_counter()
                responses = list(pool.map(client.get, paths)) if key == "parallel_lists" else [client.get("/dashboard/overview")]
                duration = (perf_counter()-start)*1000
                for response in responses:
                    body = response.raise_for_status().json()
                    assert body["code"] == 200
                    if key == "overview":
                        assert not any(section.get("status") for section in body["data"].values())
                sizes[key] = sum(len(response.content) for response in responses)
                if i >= 2:
                    samples[key].append(duration)
    return {key: {"samples": rounds, "json_bytes": sizes[key], **stats(values)}
            for key, values in samples.items()}


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=8088)
    parser.add_argument("--rounds", type=int, default=100)
    args = parser.parse_args()
    print(json.dumps(run(f"http://127.0.0.1:{args.port}", args.rounds), indent=2))
