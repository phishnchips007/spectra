"""Demo payments service that Spectra investigates. Each image tag is one version:

2.0.3  healthy
2.1.0  L1 fault: a payment that fails validation keeps its DB connection (idle in transaction)
2.2.0  L2 fault: warms a cache at startup that does not fit in the 256Mi memory limit
"""

import logging
import os
import time
from contextlib import asynccontextmanager
from decimal import Decimal

from fastapi import FastAPI, HTTPException, Response
from prometheus_client import CONTENT_TYPE_LATEST, Counter, Gauge, Histogram, generate_latest
from psycopg_pool import ConnectionPool, PoolTimeout
from pydantic import BaseModel

VERSION = os.environ["APP_VERSION"]
CURRENCIES = {"USD", "EUR", "GBP"}
log = logging.getLogger("payments")
logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")

pool = ConnectionPool(
    os.environ["DATABASE_URL"],
    min_size=2,
    max_size=int(os.environ.get("POOL_SIZE", "20")),
    timeout=5,
    open=False,
)
LEAKED = []  # the v2.1.0 bug keeps these connections referenced and never returns them

REQUESTS = Counter("payments_requests_total", "HTTP requests", ["route", "status"])
LATENCY = Histogram("payments_request_seconds", "Request latency", ["route"])
POOL_IN_USE = Gauge("payments_db_pool_in_use", "DB connections checked out")
POOL_IDLE = Gauge("payments_db_pool_idle", "DB connections idle in the pool")
POOL_WAITING = Gauge("payments_db_pool_waiting", "Requests waiting for a DB connection")


@asynccontextmanager
async def lifespan(_: FastAPI):
    log.info("starting payments-api %s", VERSION)
    if VERSION == "2.2.0":
        log.info("warming settlement cache (300 MiB)")
        app.state.cache = b"\x01" * (300 << 20)
    pool.open()
    yield
    pool.close()


app = FastAPI(lifespan=lifespan)


class PaymentIn(BaseModel):
    amount: Decimal
    currency: str


def validation_error(p: PaymentIn) -> str | None:
    if p.amount <= 0:
        return "amount must be positive"
    if p.currency not in CURRENCIES:
        return f"unknown currency {p.currency}"
    return None


def _record(route: str, status: int, started: float) -> None:
    REQUESTS.labels(route, str(status)).inc()
    LATENCY.labels(route).observe(time.perf_counter() - started)


@app.post("/payments", status_code=201)
def create_payment(p: PaymentIn) -> dict:
    started = time.perf_counter()
    try:
        conn = pool.getconn()
    except PoolTimeout:
        log.error("database pool exhausted: no connection within 5 s (pool size %s)", pool.max_size)
        _record("create", 503, started)
        raise HTTPException(503, "database unavailable") from None

    conn.execute("SELECT 1 FROM ledger_entries LIMIT 1")  # opens the transaction
    problem = validation_error(p)
    if problem:
        log.warning("validation failed: %s", problem)
        _record("create", 422, started)
        if VERSION == "2.1.0":
            LEAKED.append(conn)
        else:
            conn.rollback()
            pool.putconn(conn)
        raise HTTPException(422, problem)

    row = conn.execute(
        "INSERT INTO payments (amount, currency) VALUES (%s, %s) RETURNING id",
        (p.amount, p.currency),
    ).fetchone()
    conn.commit()
    pool.putconn(conn)
    _record("create", 201, started)
    return {"id": row[0], "amount": str(p.amount), "currency": p.currency}


@app.get("/payments/{payment_id}")
def get_payment(payment_id: int) -> dict:
    started = time.perf_counter()
    try:
        with pool.connection() as conn:
            row = conn.execute(
                "SELECT id, amount, currency FROM payments WHERE id = %s", (payment_id,)
            ).fetchone()
    except PoolTimeout:
        _record("get", 503, started)
        raise HTTPException(503, "database unavailable") from None
    if row is None:
        _record("get", 404, started)
        raise HTTPException(404, "payment not found")
    _record("get", 200, started)
    return {"id": row[0], "amount": str(row[1]), "currency": row[2]}


@app.get("/healthz")
def healthz() -> dict:
    return {"status": "ok", "version": VERSION}


@app.get("/metrics")
def metrics() -> Response:
    stats = pool.get_stats()
    POOL_IN_USE.set(stats["pool_size"] - stats["pool_available"])
    POOL_IDLE.set(stats["pool_available"])
    POOL_WAITING.set(stats.get("requests_waiting", 0))
    return Response(generate_latest(), media_type=CONTENT_TYPE_LATEST)
