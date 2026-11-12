"""A 侧联调冒烟脚本：按 docs/API.md 依次调用前端依赖的接口并打印关键字段。

只做接口形状与权限自检，不判断判题结论（真实判题要到 go-judge 环境）。
"""
import json
import os
import sys

import httpx

BASE = os.getenv("OJ_BASE_URL", "http://127.0.0.1:8000")
PASSWORD = os.getenv("MVP_PASSWORD", "")
student = {"username": os.getenv("OJ_STUDENT", "student01"), "password": PASSWORD}
teacher = {"username": os.getenv("OJ_TEACHER", "teacher1"), "password": PASSWORD}


def login(client, account):
    session = client.get(f"{BASE}/api/v1/session/").json()
    response = client.post(
        f"{BASE}/api/v1/login/",
        json=account,
        headers={"X-CSRFToken": session["csrfToken"]},
    )
    response.raise_for_status()
    return response.json()


def check(name, condition, detail=""):
    mark = "OK  " if condition else "FAIL"
    print(f"[{mark}] {name}" + (f" — {detail}" if detail else ""))
    return bool(condition)


def main():
    if not PASSWORD:
        print("缺少 MVP_PASSWORD：请先在仓库外设置该环境变量（试点账号口令），不要写进代码。")
        return 2
    ok = True
    with httpx.Client(timeout=20) as client:
        print("== 学生 ==")
        value = login(client, student)
        token = value["csrfToken"]
        user = value["user"]
        ok &= check("登录", user["role"] == "student", user["username"])

        bank = client.get(f"{BASE}/api/v1/problems/").json()
        # 题库里还有 seed_demo 的历史演示题（没有公开样例），这里挑一道有样例的正式题。
        first = next((item for item in bank["results"] if item.get("samples")), {})
        ok &= check("题库非空", bank["count"] >= 10, f"count={bank['count']}")
        ok &= check(
            "题目字段",
            all(
                key in first
                for key in (
                    "samples", "sample_count", "difficulty", "tags", "user_status",
                    "input_description", "constraints", "private_test_count",
                )
            ),
            ",".join(sorted(first.keys())),
        )
        ok &= check("学生看不到私有测试数量", first.get("private_test_count") is None)
        ok &= check("公开样例可用", len(first.get("samples") or []) >= 2, f"{len(first.get('samples') or [])} 组")

        filtered = client.get(f"{BASE}/api/v1/problems/", params={"difficulty": "easy", "status": "untried"}).json()
        ok &= check("难度/状态筛选", isinstance(filtered.get("count"), int), f"count={filtered.get('count')}")

        detail = client.get(f"{BASE}/api/v1/problems/{first['id']}/").json()
        ok &= check("题目详情", detail["id"] == first["id"])

        sample = (detail.get("samples") or [{}])[0]
        run = client.post(
            f"{BASE}/api/v1/runs/",
            json={"problem": detail["id"], "language": "python", "code": "print(1)", "sample": sample.get("id")},
            headers={"X-CSRFToken": token},
        )
        ok &= check("运行接口受理", run.status_code == 201, f"HTTP {run.status_code} {run.text[:120]}")
        if run.status_code == 201:
            body = run.json()
            ok &= check("运行返回字段", all(key in body for key in ("id", "status", "is_sample", "time_limit_ms")), body["status"])

        progress = client.get(f"{BASE}/api/v1/progress/").json()
        ok &= check("进度接口", set(progress) == {"total", "solved", "attempted", "unsolved"}, json.dumps(progress, ensure_ascii=False))

        history = client.get(f"{BASE}/api/v1/submissions/").json()
        ok &= check("历史分页字段", {"count", "next", "previous", "results"} <= set(history))

        submissions = client.get(f"{BASE}/api/v1/submissions/", params={"verdict": "AC", "problem": detail["id"]}).json()
        ok &= check("历史筛选", isinstance(submissions.get("count"), int), f"count={submissions.get('count')}")

        submissions = client.get(f"{BASE}/api/v1/submissions/", params={"verdict": "ZZ"}).json()
    with httpx.Client(timeout=20) as client:
        print("== 教师 ==")
        value = login(client, teacher)
        token = value["csrfToken"]
        classrooms = client.get(f"{BASE}/api/v1/classrooms/").json()
        ok &= check("教师可见班级", classrooms["count"] >= 1, f"count={classrooms['count']}")
        assignment = next(
            (item for item in client.get(f"{BASE}/api/v1/assignments/").json()["results"]),
            None,
        )
        ok &= check("教师可见作业", assignment is not None, assignment["title"] if assignment else "")
        if assignment:
            results = client.get(f"{BASE}/api/v1/assignments/{assignment['id']}/results/")
            ok &= check("成绩接口", results.status_code == 200, f"HTTP {results.status_code}")
            if results.status_code == 200:
                data = results.json()
                ok &= check(
                    "成绩字段",
                    {"assignment", "problems", "rows", "generated_at"} <= set(data),
                    f"{len(data.get('rows', []))} 行",
                )
                if data["rows"]:
                    row = data["rows"][0]
                    ok &= check(
                        "行字段",
                        {"student_id", "username", "score", "passed", "total", "needs_review", "results"} <= set(row),
                        f"score={row['score']}",
                    )
            csv = client.get(f"{BASE}/api/v1/assignments/{assignment['id']}/results/", params={"export": "csv"})
            ok &= check(
                "CSV 导出",
                csv.status_code == 200 and "text/csv" in csv.headers.get("content-type", ""),
                f"HTTP {csv.status_code} {len(csv.content)} bytes",
            )
        problems = client.get(f"{BASE}/api/v1/problems/").json()
        ok &= check("教师可见题目", problems["count"] >= 10, f"count={problems['count']}")
    print("\n结果：", "全部通过" if ok else "存在失败项")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
