import asyncio
from typing import Any, Dict, List, Optional, Tuple
from fastapi import APIRouter
from pydantic import BaseModel, Field
import datetime
import json
import math
from pathlib import Path

import httpx

from ..utils.state_store import get_state_store

router = APIRouter(prefix="/indices", tags=["Indices"])
TTL_SECONDS = 60 * 60 * 24 * 30  # 30 days
EMPTY_TTL_SECONDS = 60 * 10  # every provider failed: ask again soon

CODES_PATH = Path(__file__).resolve().parents[1] / "data" / "country_codes.json"


def load_country_codes() -> Dict[str, Dict[str, str]]:
    if not CODES_PATH.exists():
        return {}
    return json.loads(CODES_PATH.read_text(encoding="utf-8"))


COUNTRY_CODES = load_country_codes()


# -------------------------------------------------
# Schemas
# -------------------------------------------------
class NormalizedDTO(BaseModel):
    # 0..10
    income: Optional[float] = None
    education: Optional[float] = None
    qualityOfLife: Optional[float] = None
    safety: Optional[float] = None

    # extra indices (0..10)
    internet: Optional[float] = None
    unemployment: Optional[float] = None
    air: Optional[float] = None
    inequality: Optional[float] = None
    health: Optional[float] = None

    # US extras (0..10)
    transportPublic: Optional[float] = None
    transportCar: Optional[float] = None
    remoteWork: Optional[float] = None
    commuteTime: Optional[float] = None

    societyInternational: Optional[float] = None
    langBarrier: Optional[float] = None

    # extra indices (0..10), added for the governance/health/migration questions
    taxBurden: Optional[float] = None  # higher score = lower tax burden
    forest: Optional[float] = None
    migrants: Optional[float] = None
    educationQuality: Optional[float] = None  # WB Human Capital Index, distinct from `education` (spend-based)
    healthcareAccess: Optional[float] = None  # physicians + hospital beds per capita, combined
    governance: Optional[float] = None  # avg of Government Effectiveness + Political Stability (WGI)


class BundleDTO(BaseModel):
    key: str
    updatedAtISO: str
    normalized: NormalizedDTO
    raw: Dict[str, Any] = Field(default_factory=dict)


class BundlesPayload(BaseModel):
    keys: List[str] = Field(default_factory=list)
    includeRaw: bool = False


class BundlesResponse(BaseModel):
    items: List[BundleDTO]


# -------------------------------------------------
# World Bank indicators (id -> WB code)
# -------------------------------------------------
WB_INDICATORS: Dict[str, str] = {
    # core
    "income_gdp_per_capita_usd": "NY.GDP.PCAP.CD",
    "education_spend_pct_gdp": "SE.XPD.TOTL.GD.ZS",
    "life_expectancy_years": "SP.DYN.LE00.IN",

    # safety proxy (lower is better): Intentional homicides (per 100k)
    "homicide_per_100k": "VC.IHR.PSRC.P5",

    # extra
    "internet_users_pct": "IT.NET.USER.ZS",
    "unemployment_pct": "SL.UEM.TOTL.ZS",
    "pm25_ug_m3": "EN.ATM.PM25.MC.M3",
    "gini": "SI.POV.GINI",
    "health_exp_pc_usd": "SH.XPD.CHEX.PC.CD",

    # added for governance/health/migration/tax/forest questions — every code
    # below was verified against the live WB API before adding (some obvious
    # short-form governance codes like PV.EST/GE.EST look right but 404;
    # the WGI dataset only resolves under its GOV_WGI_*_EST aliases).
    "tax_pct_gdp": "GC.TAX.TOTL.GD.ZS",
    "forest_pct_land": "AG.LND.FRST.ZS",
    "migrant_stock_pct": "SM.POP.TOTL.ZS",
    "human_capital_index": "HD.HCI.OVRL",
    "physicians_per_1000": "SH.MED.PHYS.ZS",
    "hospital_beds_per_1000": "SH.MED.BEDS.ZS",
    "gov_effectiveness": "GOV_WGI_GE_EST",
    "political_stability": "GOV_WGI_PV_EST",
}

# -------------------------------------------------
# WHO Global Health Observatory (free, no key, odata.org-style API) — a
# second free source alongside World Bank/Census. Reuses the "oecd" field
# in country_codes.json as an iso3 code (that's what it already stores,
# despite the name) since GHO's SpatialDim also takes iso3.
# -------------------------------------------------
WHO_INDICATORS: Dict[str, str] = {
    "road_traffic_death_rate_per_100k": "RS_198",
    "uhc_service_coverage_index": "UHC_INDEX_REPORTED",
}

# -------------------------------------------------
# US Census ACS (states) — works without API key
# -------------------------------------------------
US_STATE_FIPS: Dict[str, str] = {
    "al": "01", "ak": "02", "az": "04", "ar": "05", "ca": "06", "co": "08", "ct": "09",
    "de": "10", "dc": "11", "fl": "12", "ga": "13", "hi": "15", "id": "16", "il": "17",
    "in": "18", "ia": "19", "ks": "20", "ky": "21", "la": "22", "me": "23", "md": "24",
    "ma": "25", "mi": "26", "mn": "27", "ms": "28", "mo": "29", "mt": "30", "ne": "31",
    "nv": "32", "nh": "33", "nj": "34", "nm": "35", "ny": "36", "nc": "37", "nd": "38",
    "oh": "39", "ok": "40", "or": "41", "pa": "42", "ri": "44", "sc": "45", "sd": "46",
    "tn": "47", "tx": "48", "ut": "49", "vt": "50", "va": "51", "wa": "53", "wv": "54",
    "wi": "55", "wy": "56",
}

# ACS vars:
# - income: median household income (USD)
# - gini: inequality index (0..1)
# - education/internet/unemployment/poverty are in ACS profile tables (DP)
ACS_VARS: Dict[str, str] = {
    "income_median_household_usd": "B19013_001E",
    "gini": "B19083_001E",

    "education_bachelor_plus_pct": "DP02_0068PE",
    "internet_broadband_pct": "DP02_0154PE",
    "unemployment_pct": "DP03_0009PE",
    "poverty_pct": "DP03_0128PE",

    # % WITHOUT health insurance coverage (we invert to insured)
    "uninsured_pct": "DP03_0099PE",

    # transport / work
    "commute_public_pct": "DP03_0021PE",
    "commute_drive_alone_pct": "DP03_0019PE",
    "work_from_home_pct": "DP03_0024PE",
    "commute_mean_minutes": "DP03_0025E",

    # society / language
    "foreign_born_pct": "DP02_0094PE",
    "english_only_pct": "DP02_0113PE",
}


# -------------------------------------------------
# Helpers
# -------------------------------------------------
def clamp01(v: float) -> float:
    return max(0.0, min(1.0, v))


def clamp(v: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, v))


def now_iso() -> str:
    now = datetime.datetime.now(datetime.timezone.utc)
    return now.replace(microsecond=0, tzinfo=None).isoformat() + "Z"


def has_values(value: Any) -> bool:
    if isinstance(value, dict):
        return any(has_values(item) for item in value.values())
    if isinstance(value, (list, tuple)):
        return any(has_values(item) for item in value)
    return value is not None


def bundle_ttl(normalized: Any) -> int:
    data = normalized.model_dump() if hasattr(normalized, "model_dump") else normalized
    return TTL_SECONDS if has_values(data) else EMPTY_TTL_SECONDS


def safe_float(x: Any) -> Optional[float]:
    try:
        if x is None:
            return None
        v = float(x)
        if math.isfinite(v):
            return v
        return None
    except Exception:
        return None


def round1(x: Optional[float]) -> Optional[float]:
    if x is None:
        return None
    return float(f"{x:.1f}")


def is_us_state_key(key: str) -> bool:
    # countries.usa.xx or countries.usa.xx.city
    return key.startswith("countries.usa.") and key != "countries.usa"


def parse_us_state_code(key: str) -> Optional[str]:
    parts = key.split(".")
    if len(parts) < 3:
        return None
    if parts[0] != "countries" or parts[1] != "usa":
        return None
    code = parts[2].lower()
    return code if code in US_STATE_FIPS else None


# -------------------------------------------------
# World Bank
# -------------------------------------------------
async def wb_fetch_indicator(client: httpx.AsyncClient, iso2: str, indicator: str, per_page: int = 60) -> Any:
    url = f"https://api.worldbank.org/v2/country/{iso2}/indicator/{indicator}"
    r = await client.get(url, params={"format": "json", "per_page": per_page}, timeout=25)
    r.raise_for_status()
    return r.json()


def wb_extract_latest_value(raw: Any) -> Tuple[Optional[float], Optional[str]]:
    if not (isinstance(raw, list) and len(raw) > 1 and isinstance(raw[1], list)):
        return None, None

    for row in raw[1]:
        if not isinstance(row, dict):
            continue
        val = safe_float(row.get("value"))
        date = str(row.get("date")) if row.get("date") is not None else None
        if val is not None:
            return val, date

    return None, None


def normalize_wb(latest_by_code: Dict[str, Optional[float]]) -> NormalizedDTO:
    out = NormalizedDTO()

    gdp = latest_by_code.get(WB_INDICATORS["income_gdp_per_capita_usd"])
    if gdp is not None:
        out.income = round1(clamp01(gdp / 80000.0) * 10.0)

    edu = latest_by_code.get(WB_INDICATORS["education_spend_pct_gdp"])
    if edu is not None:
        out.education = round1(clamp01(edu / 8.0) * 10.0)

    le = latest_by_code.get(WB_INDICATORS["life_expectancy_years"])
    if le is not None:
        out.qualityOfLife = round1(clamp01((le - 50.0) / (85.0 - 50.0)) * 10.0)

    hom = latest_by_code.get(WB_INDICATORS["homicide_per_100k"])
    if hom is not None:
        out.safety = round1(clamp01(1.0 - (hom / 15.0)) * 10.0)

    inet = latest_by_code.get(WB_INDICATORS["internet_users_pct"])
    if inet is not None:
        out.internet = round1(clamp01(inet / 100.0) * 10.0)

    unemp = latest_by_code.get(WB_INDICATORS["unemployment_pct"])
    if unemp is not None:
        out.unemployment = round1(clamp01(1.0 - (unemp / 25.0)) * 10.0)

    pm25 = latest_by_code.get(WB_INDICATORS["pm25_ug_m3"])
    if pm25 is not None:
        out.air = round1(clamp01(1.0 - ((pm25 - 5.0) / (35.0 - 5.0))) * 10.0)

    gini = latest_by_code.get(WB_INDICATORS["gini"])
    if gini is not None:
        out.inequality = round1(clamp01(1.0 - ((gini - 20.0) / (60.0 - 20.0))) * 10.0)

    hx = latest_by_code.get(WB_INDICATORS["health_exp_pc_usd"])
    if hx is not None:
        out.health = round1(clamp01(hx / 8000.0) * 10.0)

    tax = latest_by_code.get(WB_INDICATORS["tax_pct_gdp"])
    if tax is not None:
        # 10..35% of GDP => 10..0 (higher tax burden scores lower)
        out.taxBurden = round1(clamp01(1.0 - ((tax - 10.0) / (35.0 - 10.0))) * 10.0)

    forest = latest_by_code.get(WB_INDICATORS["forest_pct_land"])
    if forest is not None:
        out.forest = round1(clamp01(forest / 70.0) * 10.0)

    migrants = latest_by_code.get(WB_INDICATORS["migrant_stock_pct"])
    if migrants is not None:
        # 0..25% => 0..10; most countries sit well under this
        out.migrants = round1(clamp01(migrants / 25.0) * 10.0)

    hci = latest_by_code.get(WB_INDICATORS["human_capital_index"])
    if hci is not None:
        # already 0..1
        out.educationQuality = round1(clamp01(hci) * 10.0)

    physicians = latest_by_code.get(WB_INDICATORS["physicians_per_1000"])
    beds = latest_by_code.get(WB_INDICATORS["hospital_beds_per_1000"])
    health_access_parts = []
    if physicians is not None:
        health_access_parts.append(clamp01(physicians / 5.0))  # ~5 per 1000 is a strong health system
    if beds is not None:
        health_access_parts.append(clamp01(beds / 8.0))  # ~8 per 1000 is a strong health system
    if health_access_parts:
        out.healthcareAccess = round1((sum(health_access_parts) / len(health_access_parts)) * 10.0)

    gov_eff = latest_by_code.get(WB_INDICATORS["gov_effectiveness"])
    pol_stab = latest_by_code.get(WB_INDICATORS["political_stability"])
    governance_parts = []
    if gov_eff is not None:
        governance_parts.append(clamp01((gov_eff + 2.5) / 5.0))  # WGI estimates run roughly -2.5..2.5
    if pol_stab is not None:
        governance_parts.append(clamp01((pol_stab + 2.5) / 5.0))
    if governance_parts:
        out.governance = round1((sum(governance_parts) / len(governance_parts)) * 10.0)

    return out


# -------------------------------------------------
# WHO Global Health Observatory
# -------------------------------------------------
async def who_fetch_indicator(client: httpx.AsyncClient, iso3: str, indicator: str) -> Any:
    url = f"https://ghoapi.azureedge.net/api/{indicator}"
    r = await client.get(
        url,
        params={"$filter": f"SpatialDim eq '{iso3}'", "$orderby": "TimeDim desc", "$top": 5},
        timeout=25,
    )
    r.raise_for_status()
    return r.json()


def who_extract_latest_value(raw: Any) -> Tuple[Optional[float], Optional[str]]:
    rows = raw.get("value") if isinstance(raw, dict) else None
    if not isinstance(rows, list):
        return None, None

    # prefer rows with no sex breakdown (Dim1 is null) or the combined-sex row;
    # $orderby=TimeDim desc already puts the latest year first.
    candidates = [r for r in rows if isinstance(r, dict) and r.get("Dim1") in (None, "SEX_BTSX")] or rows

    for row in candidates:
        if not isinstance(row, dict):
            continue
        val = safe_float(row.get("NumericValue"))
        date = str(row.get("TimeDim")) if row.get("TimeDim") is not None else None
        if val is not None:
            return val, date

    return None, None


def normalize_who(latest_by_code: Dict[str, Optional[float]]) -> Dict[str, Optional[float]]:
    out: Dict[str, Optional[float]] = {}

    road = latest_by_code.get(WHO_INDICATORS["road_traffic_death_rate_per_100k"])
    if road is not None:
        # ~2 (safest) .. 35 (worst) deaths per 100k => 10..0
        out["roadSafety01"] = clamp01(1.0 - ((road - 2.0) / (35.0 - 2.0)))

    uhc = latest_by_code.get(WHO_INDICATORS["uhc_service_coverage_index"])
    if uhc is not None:
        # already 0..100
        out["uhcCoverage01"] = clamp01(uhc / 100.0)

    return out


def merge_who_into_wb(normalized: NormalizedDTO, who: Dict[str, Optional[float]]) -> None:
    road = who.get("roadSafety01")
    if road is not None:
        normalized.safety = round1(
            road * 10.0 if normalized.safety is None else ((normalized.safety / 10.0 + road) / 2.0) * 10.0
        )

    uhc = who.get("uhcCoverage01")
    if uhc is not None:
        normalized.healthcareAccess = round1(
            uhc * 10.0
            if normalized.healthcareAccess is None
            else ((normalized.healthcareAccess / 10.0 + uhc) / 2.0) * 10.0
        )


# -------------------------------------------------
# US Census ACS
# -------------------------------------------------
async def census_fetch(
        client: httpx.AsyncClient,
        endpoint: str,
        year: int,
        vars_list: List[str],
        state_fips: str
) -> Any:
    endpoint = endpoint.strip().lstrip("/")
    url = f"https://api.census.gov/data/{year}/{endpoint}"
    params = {
        "get": ",".join(vars_list),
        "for": f"state:{state_fips}",
    }
    r = await client.get(url, params=params, timeout=25)
    r.raise_for_status()
    return r.json()


def census_extract_row(table_json: Any) -> Dict[str, Any]:
    if not isinstance(table_json, list) or len(table_json) < 2:
        return {}
    header = table_json[0]
    row = table_json[1]
    if not isinstance(header, list) or not isinstance(row, list):
        return {}
    return {str(k): row[i] if i < len(row) else None for i, k in enumerate(header)}


def normalize_us_state_from_acs(extracted: Dict[str, Optional[float]]) -> NormalizedDTO:
    out = NormalizedDTO()

    income = extracted.get(ACS_VARS["income_median_household_usd"])
    if income is not None:
        # 30k..90k => 0..10
        out.income = round1(clamp01((income - 30000.0) / (90000.0 - 30000.0)) * 10.0)

    edu = extracted.get(ACS_VARS["education_bachelor_plus_pct"])
    if edu is not None:
        # 10..60% => 0..10
        out.education = round1(clamp01((edu - 10.0) / (60.0 - 10.0)) * 10.0)

    inet = extracted.get(ACS_VARS["internet_broadband_pct"])
    if inet is not None:
        # 60..95% => 0..10
        out.internet = round1(clamp01((inet - 60.0) / (95.0 - 60.0)) * 10.0)

    unemp = extracted.get(ACS_VARS["unemployment_pct"])
    if unemp is not None:
        # 2..15% => 10..0 (lower better)
        out.unemployment = round1(clamp01(1.0 - ((unemp - 2.0) / (15.0 - 2.0))) * 10.0)

    gini = extracted.get(ACS_VARS["gini"])
    if gini is not None:
        # 0.35..0.55 => 10..0
        out.inequality = round1(clamp01(1.0 - ((gini - 0.35) / (0.55 - 0.35))) * 10.0)

    no_ins = extracted.get(ACS_VARS["uninsured_pct"])
    insured = None if no_ins is None else (100.0 - no_ins)
    if insured is not None:
        out.health = round1(clamp01((insured - 70.0) / (98.0 - 70.0)) * 10.0)

    pov = extracted.get(ACS_VARS["poverty_pct"])
    if pov is not None:
        # 5..25% => 10..0 (lower poverty is better)
        out.qualityOfLife = round1(clamp01(1.0 - ((pov - 5.0) / (25.0 - 5.0))) * 10.0)
    # ---- transport ----
    pub = extracted.get(ACS_VARS["commute_public_pct"])
    if pub is not None:
        # 0..20% => 0..10 (для штатов 20% уже очень много)
        out.transportPublic = round1(clamp01(pub / 20.0) * 10.0)

    car = extracted.get(ACS_VARS["commute_drive_alone_pct"])
    if car is not None:
        # 90..50% => 0..10 (меньше зависимость от авто = лучше для public-ориентированного)
        # если тебе нужно "люблю машину" — можно инвертнуть ось в UI
        out.transportCar = round1(clamp01((car - 50.0) / (90.0 - 50.0)) * 10.0)

    wfh = extracted.get(ACS_VARS["work_from_home_pct"])
    if wfh is not None:
        # 0..25% => 0..10
        out.remoteWork = round1(clamp01(wfh / 25.0) * 10.0)

    tt = extracted.get(ACS_VARS["commute_mean_minutes"])
    if tt is not None:
        # 15..40 минут => 10..0 (меньше = лучше)
        out.commuteTime = round1(clamp01(1.0 - ((tt - 15.0) / (40.0 - 15.0))) * 10.0)

    # ---- society / language ----
    fb = extracted.get(ACS_VARS["foreign_born_pct"])
    if fb is not None:
        # 0..30% => 0..10
        out.societyInternational = round1(clamp01(fb / 30.0) * 10.0)

    eng = extracted.get(ACS_VARS["english_only_pct"])
    non_eng = None if eng is None else (100.0 - eng)
    if non_eng is not None:
        # "языковой барьер" как насыщенность не-англ среды:
        # 0..40% => 0..10
        out.langBarrier = round1(clamp01(non_eng / 40.0) * 10.0)

    # safety / air — no guaranteed no-key source here => keep None
    out.safety = None
    out.air = None

    return out


# -------------------------------------------------
# Core builder with persistent state cache
# -------------------------------------------------
async def build_bundle(key: str, include_raw: bool) -> BundleDTO:
    store = get_state_store()
    cache_key = f"indices:bundle:{key}:raw={1 if include_raw else 0}"

    cached = await store.get(cache_key)
    if cached:
        return BundleDTO.model_validate_json(cached)

    normalized = NormalizedDTO()
    raw_out: Dict[str, Any] = {}

    async with httpx.AsyncClient() as client:
        # ---- US STATE ----
        if is_us_state_key(key):
            code = parse_us_state_code(key)
            fips = US_STATE_FIPS.get(code or "")
            # ACS latest часто с лагом => берем (текущий год - 2)
            year = datetime.datetime.now(datetime.timezone.utc).year - 2

            if code and fips:
                # DP vars live in acs/acs1/profile, B vars in acs/acs1
                dp_vars = [
                    ACS_VARS["education_bachelor_plus_pct"],
                    ACS_VARS["internet_broadband_pct"],
                    ACS_VARS["unemployment_pct"],
                    ACS_VARS["poverty_pct"],
                    ACS_VARS["uninsured_pct"],

                    ACS_VARS["commute_public_pct"],
                    ACS_VARS["commute_drive_alone_pct"],
                    ACS_VARS["work_from_home_pct"],
                    ACS_VARS["commute_mean_minutes"],

                    ACS_VARS["foreign_born_pct"],
                    ACS_VARS["english_only_pct"],
                ]
                b_vars = [ACS_VARS["income_median_household_usd"], ACS_VARS["gini"]]

                extracted: Dict[str, Optional[float]] = {}

                try:
                    # profile
                    prof = await census_fetch(client, "acs/acs1/profile", year, dp_vars, fips)
                    row = census_extract_row(prof)
                    for v in dp_vars:
                        extracted[v] = safe_float(row.get(v))

                except Exception as e:
                    if include_raw:
                        raw_out.setdefault("us", {})["profile_error"] = str(e)

                try:
                    # base
                    base = await census_fetch(client, "acs/acs1", year, b_vars, fips)
                    row = census_extract_row(base)
                    for v in b_vars:
                        extracted[v] = safe_float(row.get(v))

                except Exception as e:
                    if include_raw:
                        raw_out.setdefault("us", {})["base_error"] = str(e)

                normalized = normalize_us_state_from_acs(extracted)

                if include_raw:
                    raw_out["us"] = {
                        **raw_out.get("us", {}),
                        "stateCode": code,
                        "stateFips": fips,
                        "acsYear": year,
                        "acsExtracted": extracted,
                    }

            bundle = BundleDTO(
                key=key,
                updatedAtISO=now_iso(),
                normalized=normalized,
                raw=raw_out if include_raw else {}
            )

            await store.set(cache_key, bundle.model_dump_json(), ex=bundle_ttl(normalized))
            return bundle

        # ---- WORLD BANK (countries) ----
        iso2 = (COUNTRY_CODES.get(key) or {}).get("wb")

        if iso2:
            indicator_codes = list(WB_INDICATORS.values())

            raw_list = await asyncio.gather(
                *(wb_fetch_indicator(client, iso2, code) for code in indicator_codes),
                return_exceptions=True
            )

            latest_by_code: Dict[str, Optional[float]] = {}
            wb_raw: Dict[str, Any] = {}

            for code, raw in zip(indicator_codes, raw_list):
                if isinstance(raw, Exception) or raw is None:
                    val, date = None, None
                else:
                    val, date = wb_extract_latest_value(raw)

                latest_by_code[code] = val

                if include_raw:
                    wb_raw[code] = {"latestValue": val, "latestDate": date}

            normalized = normalize_wb(latest_by_code)

            if include_raw:
                raw_out["worldbank"] = wb_raw

            iso3 = (COUNTRY_CODES.get(key) or {}).get("oecd")

            if iso3:
                who_codes = list(WHO_INDICATORS.values())

                who_raw_list = await asyncio.gather(
                    *(who_fetch_indicator(client, iso3, code) for code in who_codes),
                    return_exceptions=True
                )

                who_latest_by_code: Dict[str, Optional[float]] = {}
                who_raw: Dict[str, Any] = {}

                for code, raw in zip(who_codes, who_raw_list):
                    if isinstance(raw, Exception) or raw is None:
                        val, date = None, None
                    else:
                        val, date = who_extract_latest_value(raw)

                    who_latest_by_code[code] = val

                    if include_raw:
                        who_raw[code] = {"latestValue": val, "latestDate": date}

                merge_who_into_wb(normalized, normalize_who(who_latest_by_code))

                if include_raw:
                    raw_out["who"] = who_raw

    bundle = BundleDTO(
        key=key,
        updatedAtISO=now_iso(),
        normalized=normalized,
        raw=raw_out if include_raw else {}
    )

    await store.set(cache_key, bundle.model_dump_json(), ex=bundle_ttl(normalized))
    return bundle


# -------------------------------------------------
# Endpoints
# -------------------------------------------------
@router.get("/bundle", response_model=BundleDTO)
async def get_bundle(key: str, includeRaw: bool = False):
    return await build_bundle(key, includeRaw)


@router.post("/bundles", response_model=BundlesResponse)
async def get_bundles(payload: BundlesPayload):
    uniq: List[str] = []
    seen = set()
    for k in payload.keys:
        if k and k not in seen:
            uniq.append(k)
            seen.add(k)

    items = await asyncio.gather(*(build_bundle(k, payload.includeRaw) for k in uniq))
    return BundlesResponse(items=list(items))