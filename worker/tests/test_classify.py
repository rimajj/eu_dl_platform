import os

import pytest
from shapely.geometry import Point, Polygon

from chacra_worker.classify import Evidence, Natural, classify, whisp_pcrop_risk, NO, REVIEW, POSSIBLE
from chacra_worker.providers import MockProvider, analysis_geometry, geodesic_area_ha, whisp_to_analysis


def ev(sensor, loss, year=2023, until=2025, available=True, name=None):
    return Evidence(name or sensor, sensor, available, until, loss, loss, {year: loss} if loss else {})


NAT = Natural(available=True, natural_forest_ha=2.0, loss_in_natural_ha=1.0)


def test_no_loss_is_no_deforestation():
    r = classify(2.0, 1.0, [ev("Landsat", 0), ev("Sentinel-2", 0)], 0, 0, False, 0, NAT)
    assert r.status == NO
    assert any("Legalidad pendiente" in x for x in r.reasons)


def test_two_sensors_in_natural_forest_is_possible():
    r = classify(2.0, 1.5, [ev("Landsat", 1.0), ev("Sentinel-2", 1.0), ev("Sentinel-1", 1.0)], 1.0, 0, False, 0, NAT)
    assert r.status == POSSIBLE
    assert r.main_year == 2023
    assert r.confidence == "high"


def test_single_sensor_is_review():
    r = classify(2.0, 1.5, [ev("Landsat", 1.0, name="Hansen"), ev("Landsat", 0.8, name="Geobosques"), ev("Sentinel-2", 0)], 0, 0, False, 0, NAT)
    assert r.status == REVIEW
    assert r.motive.startswith("Solo un tipo de sensor")


def test_shade_coffee_is_not_deforestation():
    shade = Natural(available=True, natural_forest_ha=0.2, loss_in_natural_ha=0.05, shade_likely=True, shade_reasons=["dosel bajo"])
    r = classify(2.0, 1.8, [ev("Landsat", 1.0), ev("Sentinel-2", 1.0)], 1.0, 0, False, 0, shade)
    assert r.status == REVIEW
    assert r.motive == "Probable café o cacao bajo sombra"


def test_declared_renovation_goes_to_review():
    r = classify(2.0, 1.5, [ev("Landsat", 1.0), ev("Sentinel-2", 1.0)], 1.0, 0, False, 0, NAT, renovation_year=2022)
    assert r.status == REVIEW
    assert r.motive.startswith("Renovación")


def test_loss_on_existing_farm_goes_to_review():
    r = classify(2.0, 1.5, [ev("Landsat", 1.0), ev("Sentinel-2", 1.0)], 1.0, 80, False, 0, NAT)
    assert r.status == REVIEW


def test_loss_outside_forest_significant_is_review():
    r = classify(2.0, 0.0, [ev("Landsat", 0), ev("Sentinel-2", 0)], 0, 0, False, 0.6, NAT)
    assert r.status == REVIEW


def test_source_without_period_does_not_count_against():
    e = ev("Sentinel-2", 0, until=2023)
    e.no_data_for_period = True
    r = classify(2.0, 1.0, [ev("Landsat", 0), e], 0, 0, False, 0, NAT)
    assert r.status == NO
    assert any("Sin datos para ese periodo" in x for x in r.reasons)


def test_point_lowers_confidence():
    r = classify(2.0, 1.0, [ev("Landsat", 0), ev("Sentinel-2", 0)], 0, 0, True, 0, NAT)
    assert r.confidence == "medium"


def test_whisp_decision_tree():
    assert whisp_pcrop_risk(False, False, False, True) == "low"
    assert whisp_pcrop_risk(True, True, False, True) == "low"
    assert whisp_pcrop_risk(True, False, False, False) == "more_info_needed"
    assert whisp_pcrop_risk(True, False, False, True) == "high"


def test_whisp_mapping_convergence():
    props = {"Area": 2.0, "Unit": "ha", "EUFO_2020": 1.5, "GFC_loss_year_2019": 0.4, "GFC_loss_year_2022": 0.9, "TMF_def_2022": 0.7,
             "GLAD-S2_year_2023": 0.8, "RADD_year_2023": 0.0, "GLAD_Primary": 1.4, "TMF_undist": 1.2, "Coffee_FDaP": 0.1,
             "Ind_01_treecover": "yes", "Ind_02_commodities": "no", "Ind_03_disturbance_before_2020": "no", "Ind_04_disturbance_after_2020": "yes"}
    a = whisp_to_analysis(props, 2.0, "t")
    hansen = next(e for e in a.evidence if e.source.startswith("Hansen"))
    assert hansen.years == {2022: 0.9}  # Verlust vor 2021 zählt nicht
    assert a.agreed_loss_ha == pytest.approx(0.8)
    assert a.whisp_risk == "high"
    r = classify(a.plot_ha, a.forest_2020_ha, a.evidence, a.agreed_loss_ha, 0, False, a.loss_outside_forest_ha, a.natural)
    assert r.status == POSSIBLE


def test_whisp_mapping_shade():
    props = {"Area": 2.0, "EUFO_2020": 1.8, "GFC_loss_year_2022": 0.9, "GLAD-S2_year_2023": 0.8, "GLAD_Primary": 0.0, "TMF_undist": 0.0, "Coffee_FDaP": 1.6}
    a = whisp_to_analysis(props, 2.0, "t")
    assert a.natural.shade_likely
    r = classify(a.plot_ha, a.forest_2020_ha, a.evidence, a.agreed_loss_ha, 0, False, a.loss_outside_forest_ha, a.natural)
    assert r.status == REVIEW


def test_point_analysed_as_circle_of_declared_area():
    g = analysis_geometry(Point(-75.268412, -10.739125), 2.0)
    assert geodesic_area_ha(g) == pytest.approx(2.0, rel=0.01)


def test_mock_is_deterministic_and_marked():
    m = MockProvider()
    poly = Polygon([(-75.27, -10.74), (-75.269, -10.74), (-75.269, -10.739), (-75.27, -10.739)])
    a1, a2 = m.analyze("x", poly, 1, "coffee"), m.analyze("x", poly, 1, "coffee")
    assert a1.raw == a2.raw
    assert "MOCK" in a1.datasets[0]["name"]


@pytest.mark.skipif(not os.environ.get("WORKER_TEST_DB"), reason="WORKER_TEST_DB nicht gesetzt")
def test_worker_runs_queue_against_db():
    from chacra_worker.main import connect, run_once, schedule_monitoring
    conn = connect(os.environ["WORKER_TEST_DB"])
    total = 0
    while (n := run_once(conn, MockProvider())):
        total += n
    with conn.cursor() as c:
        c.execute("SELECT status, count(*) n FROM deforestation_checks GROUP BY 1")
        counts = {r["status"]: r["n"] for r in c.fetchall()}
        c.execute("SELECT count(*) n FROM review_cases WHERE state='open'")
        cases = c.fetchone()["n"]
        c.execute("SELECT count(*) n FROM (SELECT plot_id FROM deforestation_checks GROUP BY plot_id HAVING count(*) > 1) x")
        dup = c.fetchone()["n"]
    assert total > 0
    assert dup == 0  # jede Parzelle genau einmal geprüft
    assert counts.get("no_deforestation", 0) > counts.get("review", 0)
    assert cases == counts.get("review", 0) + counts.get("possible_deforestation", 0)
    assert schedule_monitoring(conn, 30) == 0
