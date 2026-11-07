# Team development rules

- This is 广州理工 OJ, based on the MIT-licensed PaperLeet offline snapshot recorded in `docs/UPSTREAM.md`.
- Read `docs/ARCHITECTURE.md` and `docs/TEAM_DEVELOPMENT.md` before changing interfaces.
- `web/src/school/` owns the school portal and HTTP client; keep original PaperLeet learning components reusable.
- `backend/school/` owns business models, object permissions and tasks. Use Django migrations for every schema change.
- All learner execution goes through the isolated judge adapter. Never use `eval`, `exec`, or host subprocesses for submitted code in API/worker processes.
- Do not send private cases, reference solutions or secrets to student APIs or AI context. Grade stdio outputs on the trusted worker side.
- Enforce class/assignment ownership in querysets and writes. Browser client IDs and reported browser passes are not credentials or official grades.
- A disabled/unavailable provider must produce an explicit status, never a fabricated successful result.
- Do not commit `.env`, credentials, databases, node_modules, reports or private student data.
- Keep original copyright, license and reference provenance. Website-private source is not included.
- Run `python scripts/check_project.py` with the project virtualenv before merging; add meaningful regression coverage for permissions, queue state and judge changes.
- Update Chinese team docs when commands, routes, environment variables or supported exercise types change.
