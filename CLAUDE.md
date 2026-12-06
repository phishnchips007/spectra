# Spectra

Evidence-first investigation of Kubernetes incidents. The finished-product spec is `docs/SPEC.md`; build toward it, milestone by milestone.

## Commands
- Install: `uv sync`
- Test: `uv run pytest`
- Lint/format: `uv run ruff check . && uv run ruff format --check .`
- Investigate a fixture (paid model call): `uv run --env-file .env python main.py --fixture F1`
- Cluster session: `deploy/up.sh`, then `deploy/connect.sh` (writes deploy/.session.env), then the `api-live` launch config; `deploy/down.sh` when done
- Evals (paid, needs approval): `uv run --env-file .env python -m evals.run --runs 3 --baseline`

## Rules
- Synthetic data and the isolated demo cluster only. Never real employer or customer systems.
- Never commit `.env` or secrets. Paid model calls and infrastructure changes need the owner's approval.
- Remediation stays disabled unless `SPECTRA_REMEDIATION_ENABLED=true` in the demo environment.
- Owner is learning: explain new terms and commands in plain language.
