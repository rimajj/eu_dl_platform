"""Klassifikation der Satellitenevidenz in drei Zustände.

Portiert aus Chacra Clara (https://github.com/av-gomez/chacra-clara, chacra/estado.py, Version 2 vom 11.11.2026),
MIT-Lizenz, Copyright (c) 2026 Amanda Gomez. Siehe THIRD_PARTY.md. Änderungen: englische Bezeichner, Zustände
auf die Plattform abgebildet, Sensor "Sentinel-1" (RADD) ergänzt, Konfiguration der Schwellen über Argumente.

Principios (Chacra Clara):
  1. El mapa JRC GFC2020 NO es la verdad: en la selva alta confunde café y cacao bajo sombra con bosque. Para
     "posible deforestación" se exige además evidencia de BOSQUE NATURAL en 2020.
  2. Las fuentes se cuentan por TIPO DE SENSOR (Landsat, Sentinel-2, Sentinel-1), no por nombre. Se necesitan dos.
  3. Una fuente que no cubre el año de la pérdida dice "sin datos para ese periodo" y no cuenta en contra.
  4. Si la cooperativa declaró una renovación en el año de la pérdida (±1 año), va a "revisar".
  5. "Sin deforestación detectada" no significa que pueda ir a Europa: la legalidad queda pendiente.
"""
from __future__ import annotations

from dataclasses import dataclass, field

LOSS_MIN_HA = 0.1
SIGNIFICANT_HA = 0.5
SIGNIFICANT_SMALL_HA = 0.2
SIGNIFICANT_SMALL_PCT = 10.0
PRIOR_FARM_PCT = 50.0
MIN_SENSORS = 2
RENOVATION_TOLERANCE_YEARS = 1

NO = "no_deforestation"
REVIEW = "review"
POSSIBLE = "possible_deforestation"


def ha(x: float, d: int = 2) -> str:
    return f"{x:.{d}f} ha".replace(".", ",")


def pct(x: float) -> str:
    return f"{x:.0f} %"


@dataclass
class Evidence:
    """Was eine Verlustquelle über eine Parzelle sagt."""
    source: str
    sensor: str
    available: bool
    covers_until: int = 2025
    loss_in_forest_ha: float = 0.0   # Verlust nach 2020, wo JRC 2020 Wald zeigte
    loss_total_ha: float = 0.0
    years: dict = field(default_factory=dict)
    no_data_for_period: bool = False
    note: str = ""


@dataclass
class Natural:
    """Evidenz für natürlichen Wald 2020 (Abgrenzung zu Schattenkaffee/-kakao)."""
    available: bool = False
    natural_forest_ha: float = 0.0
    loss_in_natural_ha: float = 0.0
    mean_height_m: float | None = None
    shade_likely: bool = False
    shade_reasons: list = field(default_factory=list)


@dataclass
class Result:
    status: str
    confidence: str
    reasons: list
    motive: str
    forest_2020_ha: float
    forest_2020_pct: float
    agreed_loss_ha: float
    main_year: int | None


def is_significant(loss_ha: float, plot_ha: float) -> bool:
    if loss_ha >= SIGNIFICANT_HA:
        return True
    p = 100 * loss_ha / plot_ha if plot_ha > 0 else 0
    return loss_ha >= SIGNIFICANT_SMALL_HA and p >= SIGNIFICANT_SMALL_PCT


def classify(plot_ha: float, forest_2020_ha: float, evidence: list[Evidence], agreed_loss_ha: float, loss_on_prior_farm_pct: float,
             is_point: bool, loss_outside_forest_ha: float, natural: Natural, renovation_year: int | None = None) -> Result:
    reasons: list[str] = []
    usable = [e for e in evidence if e.available and not e.no_data_for_period]
    detecting = [e for e in usable if e.loss_in_forest_ha >= LOSS_MIN_HA]
    sensors = sorted({e.sensor for e in detecting})
    largest = max([e.loss_in_forest_ha for e in usable], default=0.0)
    forest_pct = 100 * forest_2020_ha / plot_ha if plot_ha > 0 else 0.0

    years: dict[int, float] = {}
    for e in detecting:
        for y, h in e.years.items():
            years[int(y)] = years.get(int(y), 0) + h
    main_year = max(years, key=years.get) if years else None

    if forest_2020_ha < LOSS_MIN_HA:
        reasons.append("En 2020 casi no había cobertura de bosque en la parcela según el mapa JRC de la UE.")
    else:
        reasons.append(f"El mapa JRC de la UE marca {ha(forest_2020_ha)} de cobertura de bosque en 2020 ({pct(forest_pct)} de la parcela). "
                       "Ese mapa no es vinculante y puede confundir café o cacao bajo sombra con bosque.")

    renovated = renovation_year is not None and main_year is not None and abs(int(renovation_year) - main_year) <= RENOVATION_TOLERANCE_YEARS

    if not detecting:
        if is_significant(loss_outside_forest_ha, plot_ha):
            status, motive = REVIEW, "Pérdida de árboles en chacra existente (posible renovación o poda)"
            reasons.append(f"Hay {ha(loss_outside_forest_ha)} con pérdida de árboles después de 2020 en partes que en 2020 no eran bosque. "
                           "Si era chacra, no es deforestación según la EUDR: puede ser renovación, poda de sombra o quema. Hay que confirmarlo.")
        else:
            status, motive = NO, "Ninguna fuente ve pérdida de bosque después de 2020"
            reasons.append(f"Ninguna fuente ve pérdida de bosque después de 2020 por encima de {ha(LOSS_MIN_HA, 1)}.")
            if forest_pct > 60:
                reasons.append("Si la parcela es café o cacao bajo sombra, guarde pruebas de que el sistema agroforestal existía antes de 2021 (fotos, constancias).")
    else:
        two_sensors = len(sensors) >= MIN_SENSORS and is_significant(agreed_loss_ha, plot_ha)
        natural_forest = natural.available and not natural.shade_likely and is_significant(natural.loss_in_natural_ha, plot_ha)
        prior_farm = loss_on_prior_farm_pct >= PRIOR_FARM_PCT
        if two_sensors and natural_forest and not prior_farm and not renovated:
            status, motive = POSSIBLE, "Dos sensores ven pérdida en bosque natural"
            reasons.append(f"Dos tipos de sensor ({' y '.join(sensors)}) coinciden en {ha(agreed_loss_ha)} de pérdida después de 2020.")
            reasons.append(f"De esa pérdida, {ha(natural.loss_in_natural_ha)} cae en bosque natural en 2020"
                           + (f" (dosel de {natural.mean_height_m:.0f} m en 2020)." if natural.mean_height_m else "."))
        else:
            status = REVIEW
            motives: list[str] = []
            if renovated:
                motives.append("Renovación declarada en el año de la pérdida")
                reasons.append(f"La cooperativa declaró una renovación en {renovation_year}, el mismo periodo de la pérdida ({main_year}). "
                               "Una renovación no es deforestación: el técnico debe confirmarla con fotos y el testimonio del productor.")
            if not natural.available:
                motives.append("Sin capa de bosque natural para confirmar")
                reasons.append("No hay datos de bosque natural para esta zona: no se puede descartar café bajo sombra.")
            elif natural.shade_likely or not is_significant(natural.loss_in_natural_ha, plot_ha):
                motives.append("Probable café o cacao bajo sombra")
                detail = "; ".join(natural.shade_reasons) or f"solo {ha(natural.loss_in_natural_ha)} de la pérdida cae en bosque natural"
                reasons.append(f"Probable café o cacao bajo sombra: {detail}. La pérdida puede ser renovación o poda, que no son deforestación.")
            if len(sensors) < MIN_SENSORS:
                motives.append(f"Solo un tipo de sensor ({sensors[0]}) ve pérdida")
                names = ", ".join(f"{e.source} ({ha(e.loss_in_forest_ha)})" for e in detecting)
                reasons.append(f"Solo un tipo de sensor ({sensors[0]}) ve pérdida: {names}. Falta la confirmación de otro sensor.")
            elif not is_significant(agreed_loss_ha, plot_ha):
                motives.append("Pérdida marginal")
                reasons.append(f"Los sensores coinciden solo en {ha(agreed_loss_ha)}: es una pérdida marginal (poda de sombra, un árbol caído o un borde).")
            if prior_farm:
                motives.append("La pérdida cae en chacra existente")
                reasons.append(f"El {pct(loss_on_prior_farm_pct)} de la pérdida cae donde en 2020 ya había cultivo o pasto: puede ser renovación, poda o quema de una chacra.")
            priority = ["Renovación", "Solo un tipo", "Pérdida marginal", "Probable café", "La pérdida cae", "Sin capa"]
            motives.sort(key=lambda m: next((i for i, p in enumerate(priority) if m.startswith(p)), 99))
            motive = motives[0] if motives else "Evidencia insuficiente"

    no_data = [e.source for e in evidence if e.available and e.no_data_for_period]
    if no_data:
        reasons.append(f"Sin datos para ese periodo (no cuentan en contra): {', '.join(no_data)}.")

    missing = [e.source for e in evidence if not e.available]
    if status == NO:
        confidence = "high" if not missing and largest < LOSS_MIN_HA / 2 and natural.available else "medium"
    elif status == POSSIBLE:
        confidence = "high" if agreed_loss_ha >= 0.5 * largest and len(detecting) >= 3 else "medium"
    else:
        confidence = "low" if len(sensors) == 1 and largest >= SIGNIFICANT_HA else "medium"
    if is_point:
        reasons.append("La parcela es un punto: se analizó un círculo con el área declarada. Un polígono sería más preciso.")
        if confidence == "high":
            confidence = "medium"
    if missing:
        reasons.append(f"Sin datos de: {', '.join(missing)}.")
    if status == NO:
        reasons.append("Legalidad pendiente de verificar (tenencia, permisos y derechos de terceros).")
    return Result(status, confidence, reasons, motive, round(forest_2020_ha, 3), round(forest_pct, 1), round(agreed_loss_ha, 3), main_year)


def whisp_pcrop_risk(ind1_treecover: bool, ind2_commodities: bool, ind3_dist_before: bool, ind4_dist_after: bool) -> str:
    """Entscheidungsbaum für Dauerkulturen aus Whisp (MIT, FAO/Forest Data Partnership, risk.py add_risk_pcrop_col)."""
    if not ind1_treecover or ind2_commodities or ind3_dist_before:
        return "low"
    if not ind4_dist_after:
        return "more_info_needed"
    return "high"
