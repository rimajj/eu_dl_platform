"""Geo-Worker: arbeitet die Job-Queue in PostgreSQL ab (SELECT … FOR UPDATE SKIP LOCKED).

Jobs:
  deforestation_check  {plot_id, trigger}  → neue Zeile in deforestation_checks (unveränderbar, versioniert)
  plot_changed         {plot_id, version}  → Neuprüfung nach Geometrieänderung
Zusätzlich periodisch: laufende Überwachung (Neuprüfung aller Parzellen alle MONITOR_INTERVAL_DAYS Tage)
und Alarme, wenn sich der Status verschlechtert.
"""
from __future__ import annotations

import json
import logging
import os
import signal
import socket
import time
from dataclasses import asdict

import psycopg
from psycopg.rows import dict_row

from .classify import classify, NO, REVIEW, POSSIBLE
from .providers import make_provider, parse_geojson

log = logging.getLogger("chacra.worker")
METHOD_VERSION = "chacra-clara-v2+whisp-pcrop"
RANK = {NO: 0, "error": 1, REVIEW: 2, POSSIBLE: 3}


def connect(url: str | None = None) -> psycopg.Connection:
    conn = psycopg.connect(url or os.environ.get("WORKER_DATABASE_URL") or os.environ["DATABASE_URL"], row_factory=dict_row, autocommit=False)
    with conn.cursor() as c:
        c.execute("SELECT set_config('app.bypass','on', false)")
    conn.commit()
    return conn


def claim(conn, kinds: tuple[str, ...], worker_id: str, limit: int = 10) -> list[dict]:
    with conn.cursor() as c:
        c.execute("""UPDATE jobs SET status='running', locked_at=now(), locked_by=%s, attempts=attempts+1 WHERE id IN (
            SELECT id FROM jobs WHERE kind = ANY(%s) AND status='queued' AND run_after <= now() ORDER BY id LIMIT %s FOR UPDATE SKIP LOCKED)
            RETURNING id, kind, payload, attempts""", (worker_id, list(kinds), limit))
        rows = c.fetchall()
    conn.commit()
    return rows


def check_plot(conn, provider, plot_id: str, trigger: str) -> dict | None:
    with conn.cursor() as c:
        c.execute("""SELECT p.id, p.org_id, p.version, p.crop, p.declared_area_ha::float AS declared_area_ha, p.renovation_year, ST_AsGeoJSON(p.geom) AS g,
                       (SELECT status FROM deforestation_checks d WHERE d.plot_id = p.id ORDER BY created_at DESC LIMIT 1) AS previous,
                       (SELECT plot_version FROM deforestation_checks d WHERE d.plot_id = p.id ORDER BY created_at DESC LIMIT 1) AS previous_version
                     FROM plots p WHERE p.id = %s AND p.deleted_at IS NULL""", (plot_id,))
        p = c.fetchone()
    if not p or not p["g"]:
        return None
    # Geometrie unverändert und bereits geprüft → keine doppelte Prüfung (außer manuell/Überwachung)
    if trigger in ("initial", "geometry_changed") and p["previous_version"] == p["version"]:
        return None
    geom = parse_geojson(p["g"])
    try:
        a = provider.analyze(str(p["id"]), geom, p["declared_area_ha"], p["crop"])
        r = classify(a.plot_ha, a.forest_2020_ha, a.evidence, a.agreed_loss_ha, a.loss_on_prior_farm_pct,
                     geom.geom_type == "Point", a.loss_outside_forest_ha, a.natural, p["renovation_year"])
        status, confidence, reasons, motive = r.status, r.confidence, r.reasons, r.motive
        evidence = {"plot_ha": a.plot_ha, "forest_2020_ha": r.forest_2020_ha, "forest_2020_pct": r.forest_2020_pct,
                    "agreed_loss_ha": r.agreed_loss_ha, "main_year": r.main_year, "evidence": [asdict(e) for e in a.evidence],
                    "natural": asdict(a.natural), "raw": a.raw}
        if a.whisp_risk:
            reasons = reasons + [f"Segunda opinión (árbol de decisión Whisp para cultivos permanentes): riesgo «{a.whisp_risk}»."]
        datasets, prov, whisp = a.datasets, a.provider, a.whisp_risk
    except Exception as e:  # Datenquelle nicht erreichbar → Fehlerzeile, damit es sichtbar ist
        log.warning("Prüfung %s fehlgeschlagen: %s", plot_id, e)
        status, confidence, reasons, motive = "error", None, [f"Error en el análisis: {e}"], "error"
        evidence, datasets, prov, whisp = {}, [], getattr(provider, "name", "?"), None
    with conn.cursor() as c:
        c.execute("""INSERT INTO deforestation_checks (org_id, plot_id, plot_version, status, confidence, motive, reasons, evidence, datasets, whisp_risk, provider, method_version, trigger)
                     VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
                  (p["org_id"], p["id"], p["version"], status, confidence, motive, json.dumps(reasons, ensure_ascii=False), json.dumps(evidence, default=str),
                   json.dumps(datasets), whisp, prov, METHOD_VERSION, trigger))
        check_id = c.fetchone()["id"]
        if status in (REVIEW, POSSIBLE):
            c.execute("""INSERT INTO review_cases (org_id, plot_id, check_id) VALUES (%s,%s,%s)
                         ON CONFLICT (plot_id) WHERE state IN ('open','in_progress') DO NOTHING""", (p["org_id"], p["id"], check_id))
        prev = p["previous"]
        if prev and status != "error" and RANK.get(status, 0) > RANK.get(prev, 0):
            c.execute("""INSERT INTO alerts (org_id, plot_id, kind, severity, message, data) VALUES (%s,%s,'deforestation_status_worse',%s,%s,%s)""",
                      (p["org_id"], p["id"], "high" if status == POSSIBLE else "warning", f"Estado cambió de «{prev}» a «{status}»: {motive}",
                       json.dumps({"check_id": str(check_id), "previous": prev, "trigger": trigger})))
    conn.commit()
    return {"status": status, "check_id": str(check_id)}


def schedule_monitoring(conn, days: int) -> int:
    """Laufende Überwachung: Parzellen, deren letzte Prüfung älter als `days` ist, erneut einreihen."""
    with conn.cursor() as c:
        c.execute("""INSERT INTO jobs (kind, payload)
            SELECT 'deforestation_check', jsonb_build_object('plot_id', p.id::text, 'trigger', 'monitoring') FROM plots p
            WHERE p.deleted_at IS NULL AND p.geom IS NOT NULL
              AND NOT EXISTS (SELECT 1 FROM deforestation_checks d WHERE d.plot_id = p.id AND d.created_at > now() - make_interval(days => %s))
              AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.kind = 'deforestation_check' AND j.status IN ('queued','running') AND j.payload->>'plot_id' = p.id::text)""", (days,))
        n = c.rowcount
    conn.commit()
    return n


def run_once(conn, provider, worker_id: str = "test") -> int:
    jobs = claim(conn, ("deforestation_check", "plot_changed"), worker_id)
    for j in jobs:
        try:
            trigger = j["payload"].get("trigger", "geometry_changed" if j["kind"] == "plot_changed" else "manual")
            check_plot(conn, provider, j["payload"]["plot_id"], trigger)
            with conn.cursor() as c:
                c.execute("UPDATE jobs SET status='done', finished_at=now() WHERE id=%s", (j["id"],))
        except Exception as e:  # noqa: BLE001
            conn.rollback()
            with conn.cursor() as c:
                c.execute("UPDATE jobs SET status=CASE WHEN attempts >= 5 THEN 'failed' ELSE 'queued' END, run_after=now() + make_interval(mins => attempts * 5), last_error=%s WHERE id=%s", (str(e)[:2000], j["id"]))
        conn.commit()
    return len(jobs)


def main() -> None:
    logging.basicConfig(level=os.environ.get("LOG_LEVEL", "INFO"), format="%(asctime)s %(levelname)s %(message)s")
    provider = make_provider()
    worker_id = f"{socket.gethostname()}:{os.getpid()}"
    interval = int(os.environ.get("MONITOR_INTERVAL_DAYS", "30"))
    # Mindestabstand zwischen Anfragen an externe Dienste (Whisp: freundlich bleiben)
    pause = float(os.environ.get("REQUEST_PAUSE_SECONDS", "0.5" if provider.name == "whisp" else "0"))
    stop = False

    def _stop(*_):
        nonlocal stop
        stop = True
    signal.signal(signal.SIGTERM, _stop)
    signal.signal(signal.SIGINT, _stop)
    conn = connect()
    log.info("Worker %s gestartet, Datenquelle: %s", worker_id, provider.name)
    last_monitor = 0.0
    while not stop:
        try:
            if time.time() - last_monitor > 3600:
                n = schedule_monitoring(conn, interval)
                if n:
                    log.info("Überwachung: %d Parzellen eingereiht", n)
                last_monitor = time.time()
            done = run_once(conn, provider, worker_id)
            if pause and done:
                time.sleep(pause * done)
            if not done:
                time.sleep(3)
        except psycopg.OperationalError as e:
            log.error("DB-Verbindung verloren: %s – neuer Versuch in 5 s", e)
            time.sleep(5)
            conn = connect()


if __name__ == "__main__":
    main()
