import stats from "./countryStats.json";
import {countries, usStates, type CountryEntity} from "./countries";
import {countryFactsFor, type CountryFacts} from "./countryFacts";
import {US_STATE_NATURE} from "./usStateNature";

// Everything a quiz answer can ask of a place, each 0..1. "transit" or "health"
// are measured statistics ranked among all countries (1 = the best one), so a
// country is never "average" merely because a figure's natural scale is narrow.
export type TraitKey =
    | "warmWinter" | "seasons" | "coldWinter" | "heat"
    | "safe" | "cheap" | "comfort" | "large"
    | "water" | "nature" | "transit" | "car"
    | "megacity" | "midCity" | "smallTown" | "urban"
    | "orderly" | "simpleRules" | "support" | "international"
    | "lowTax" | "career" | "open" | "familiar" | "travel"
    | "health" | "russian" | "english" | "calmGround";

export type Traits = Partial<Record<TraitKey, number>>;

export type IndexKey =
    | "income" | "education" | "safety" | "health" | "internet" | "unemployment"
    | "air" | "inequality" | "transportPublic" | "societyInternational"
    | "remoteWork" | "commuteTime";

/** 0..10 for the result card; an unpublished figure is simply absent. */
export type Indices = Partial<Record<IndexKey, number>>;

export type PlaceProfile = { traits: Traits; indices: Indices; live100: number | null };

type Row = Record<string, number | undefined>;

type Meta = {iso2: string; en: string; ru: string; europe?: boolean};

const countryRows = stats.countries as unknown as Record<string, Row>;
const countryMeta = stats.countries as unknown as Record<string, Meta>;
const stateRows = stats.states as unknown as Record<string, Row>;

export const STATS_UPDATED = stats.updated;

const clamp01 = (value: number) => Math.max(0, Math.min(1, value));
const known = (value: number | undefined | null): value is number => typeof value === "number" && Number.isFinite(value);

/** Average of the parts that exist; undefined when none does. */
function mean(...parts: Array<number | undefined>) {
    const values = parts.filter(known);
    return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : undefined;
}

const not = (value: number | undefined) => (known(value) ? 1 - value : undefined);
const map = (value: number | undefined, change: (value: number) => number) => (known(value) ? change(value) : undefined);

/** Position of each value among the others: 0 lowest, 1 highest, ties share the middle. */
function ranks(values: Record<string, number | undefined>): Record<string, number | undefined> {
    const sorted = Object.values(values).filter(known).sort((a, b) => a - b);
    const last = sorted.length - 1;
    return Object.fromEntries(Object.entries(values).map(([key, value]) => {
        if (!known(value) || last < 1) return [key, undefined];
        return [key, (sorted.indexOf(value) + sorted.lastIndexOf(value)) / 2 / last];
    }));
}

const rankBy = <T>(rows: Record<string, T>, pick: (row: T, key: string) => number | undefined) =>
    ranks(Object.fromEntries(Object.entries(rows).map(([key, row]) => [key, pick(row, key)])));

/** What the hottest month feels like, from its temperature and humidity (BoM apparent temperature, still air). */
function feltHeat(temperature: number, humidity: number) {
    const vapour = (humidity / 100) * 6.105 * Math.exp((17.27 * temperature) / (237.7 + temperature));
    return temperature + 0.33 * vapour - 4;
}

const calmGround = (facts: CountryFacts | null) =>
    (facts ? clamp01({low: 1, moderate: 0.5, high: 0}[facts.seismicRisk] - (facts.volcanic ? 0.15 : 0)) : undefined);

// Residents pay no personal income tax there; government revenue comes from oil
// or duties and would otherwise read as a high tax burden.
const NO_INCOME_TAX = new Set([
    "uae", "qatar", "kuwait", "bahrain", "oman", "saudi_arabia", "brunei", "bermuda", "cayman_islands", "bahamas",
]);
const STATE_NO_INCOME_TAX = new Set(["ak", "fl", "nv", "nh", "sd", "tn", "tx", "wa", "wy"]);
const STATE_HIGH_INCOME_TAX = new Set(["ca", "hi", "ny", "nj", "dc", "or", "mn", "ma", "vt"]);
const STATE_AREA_LARGE = new Set(["ak", "tx", "ca", "mt", "nm", "az", "nv", "co", "or", "wy", "mi", "mn", "ut", "id", "ks", "ne", "sd", "wa"]);
const STATE_AREA_SMALL = new Set(["dc", "ri", "de", "ct", "nj", "nh", "vt", "ma", "hi", "md"]);

const entityByCode = Object.fromEntries(countries.map((entity) => [entity.key.slice("countries.".length), entity]));

const r = {
    price: rankBy(entityByCode, (entity) => entity.costUSD.single),
    area: rankBy(countryRows, (row) => row.area),
    income: rankBy(countryRows, (row) => row.gdpPpp ?? row.gdp),
    jobless: rankBy(countryRows, (row) => row.unemployment),
    education: rankBy(countryRows, (row) => row.hci),
    schooling: rankBy(countryRows, (row) => row.education),
    internet: rankBy(countryRows, (row) => row.internet),
    pollution: rankBy(countryRows, (row) => row.pm25),
    gini: rankBy(countryRows, (row) => row.gini),
    life: rankBy(countryRows, (row) => row.life),
    healthSpend: rankBy(countryRows, (row) => row.healthSpend),
    physicians: rankBy(countryRows, (row) => row.physicians),
    beds: rankBy(countryRows, (row) => row.beds),
    forest: rankBy(countryRows, (row) => row.forest),
    transit: rankBy(countryRows, (row) => row.transit),
    urban: rankBy(countryRows, (row) => row.urban),
    law: rankBy(countryRows, (row) => row.law),
    effectiveness: rankBy(countryRows, (row) => row.effectiveness),
    regulation: rankBy(countryRows, (row) => row.regulation),
    voice: rankBy(countryRows, (row) => row.voice),
    protection: rankBy(countryRows, (row) => row.protection),
    revenue: rankBy(countryRows, (row, key) =>
        NO_INCOME_TAX.has(key) ? 0 : map(row.revenue, (value) => Math.max(0, value - (row.rents ?? 0)))),
    migrants: rankBy(countryRows, (row) => row.migrants),
    neighbours: rankBy(countryRows, (row) => row.neighbours),
    // Jersey or Taiwan publish one of the three figures: that alone must not make
    // a place the safest in the world, so an "average" part is added to it.
    safe: rankBy(countryRows, (row) => mean(
        known(row.roads) || known(row.stability) ? undefined : 0.5,
        map(row.homicide, (value) => clamp01(1 - value / 15)),
        map(row.roads, (value) => clamp01(1 - (value - 2) / 33)),
        map(row.stability, (value) => clamp01((value + 2.5) / 4)),
    )),
};

function countryProfile(code: string): PlaceProfile {
    const row = countryRows[code] ?? {};
    const entity = entityByCode[code]!;
    const facts = countryFactsFor(entity.key);
    const at = (name: keyof typeof r) => r[name][code];

    const felt = known(row.hot) && known(row.humid) ? feltHeat(row.hot, row.humid) : undefined;
    const megacity = map(row.largestCity, (people) => clamp01(Math.log10(people / 3e5) / Math.log10(1e7 / 3e5)));
    // A populous country has mid-size cities whatever its capital looks like.
    const midCity = map(row.largestCity, (people) => Math.max(
        clamp01(1 - Math.abs(Math.log10(people / 1.2e6))),
        (row.population ?? 0) > 3e7 ? 0.7 : 0,
    ));
    const health = mean(at("life"), at("healthSpend"), at("physicians"), at("beds"));
    const comfort = mean(at("income"), at("effectiveness"), at("internet"), at("life"));

    const traits: Traits = {
        warmWinter: map(row.cold, (value) => clamp01((value + 3) / 15)),
        seasons: known(row.hot) && known(row.cold) ? clamp01((row.hot - row.cold - 4) / 18) : undefined,
        coldWinter: map(row.cold, (value) => clamp01((8 - value) / 16)),
        heat: map(felt, (value) => clamp01((value - 18) / 16)),
        safe: at("safe"),
        cheap: not(at("price")),
        comfort,
        large: at("area"),
        water: facts ? (facts.island ? 1 : facts.coastline ? 0.6 + 0.35 * (1 - (at("area") ?? 0.5)) : 0.05) : undefined,
        nature: mean(at("forest"), map(row.peak, (value) => clamp01(value / 3500))),
        transit: map(at("transit"), (value) => 0.7 * value + 0.3 * (at("urban") ?? 0.5)),
        car: mean(at("income"), not(at("transit"))),
        megacity,
        midCity,
        smallTown: mean(not(at("urban")), not(megacity)),
        urban: mean(at("urban"), megacity),
        orderly: mean(at("law"), at("effectiveness")),
        simpleRules: at("regulation"),
        support: mean(at("protection"), at("revenue")),
        international: at("migrants"),
        lowTax: not(at("revenue")),
        career: mean(at("income"), at("income"), not(at("jobless"))),
        open: at("voice"),
        familiar: clamp01(0.55 * (entity.languages.russian / 3) + (countryMeta[code]?.europe ? 0.3 : 0)
            + (facts?.mainReligion.includes("Orthodox") ? 0.15 : 0)),
        travel: at("neighbours"),
        health,
        russian: entity.languages.russian / 3,
        english: entity.languages.english / 3,
        calmGround: calmGround(facts),
    };

    return {
        traits,
        indices: toIndices({
            income: at("income"), education: mean(at("education"), at("schooling")), safety: at("safe"), health,
            internet: at("internet"), unemployment: not(at("jobless")), air: not(at("pollution")), inequality: not(at("gini")),
            transportPublic: at("transit"), societyInternational: at("migrants"),
        }),
        live100: rating([at("income"), at("safe"), health, not(at("pollution")), mean(at("education"), at("schooling")),
            at("effectiveness"), at("internet"), at("life"), not(at("jobless"))]),
    };
}

/** An overall figure needs most of its parts, otherwise it would be a guess. */
function rating(parts: Array<number | undefined>) {
    const values = parts.filter(known);
    return values.length >= 5 ? Math.round(100 * (mean(...values) as number)) : null;
}

function toIndices(parts: Partial<Record<IndexKey, number | undefined>>): Indices {
    return Object.fromEntries(Object.entries(parts).filter(([, value]) => known(value)).map(([key, value]) => [key, Math.round((value as number) * 100) / 10]));
}

const s = {
    price: rankBy(Object.fromEntries(usStates.map((entity) => [entity.key.slice(-2), entity])), (entity) => entity.costUSD.single),
    income: rankBy(stateRows, (row) => row.income),
    jobless: rankBy(stateRows, (row) => row.unemployment),
    degree: rankBy(stateRows, (row) => row.degree),
    internet: rankBy(stateRows, (row) => row.internet),
    poverty: rankBy(stateRows, (row) => row.poverty),
    gini: rankBy(stateRows, (row) => row.gini),
    uninsured: rankBy(stateRows, (row) => row.uninsured),
    transit: rankBy(stateRows, (row) => row.transit),
    car: rankBy(stateRows, (row) => row.driveAlone),
    fromHome: rankBy(stateRows, (row) => row.fromHome),
    commute: rankBy(stateRows, (row) => row.commute),
    foreignBorn: rankBy(stateRows, (row) => row.foreignBorn),
    homicide: rankBy(stateRows, (row) => row.homicide),
    aqi: rankBy(stateRows, (row) => row.aqi),
};

function stateProfile(code: string, usa: PlaceProfile): PlaceProfile {
    const [warm, seasons, cold, heat, water, nature, megacity, midCity, smallTown] = (US_STATE_NATURE[code] ?? Array(9).fill(0)).map((value) => value / 3);
    const at = (name: keyof typeof s) => s[name][code];
    const own = rating([at("income"), not(at("homicide")), not(at("uninsured")), not(at("aqi")), at("degree"),
        at("internet"), not(at("poverty")), not(at("jobless"))]);

    return {
        traits: {
            ...usa.traits,
            warmWinter: warm, seasons, coldWinter: cold, heat, water, nature, megacity, midCity, smallTown, urban: megacity,
            large: STATE_AREA_LARGE.has(code) ? 1 : STATE_AREA_SMALL.has(code) ? 0 : 0.5,
            safe: not(at("homicide")),
            cheap: not(at("price")),
            comfort: mean(at("income"), at("internet"), not(at("poverty"))),
            transit: at("transit"),
            car: at("car"),
            support: mean(not(at("uninsured")), not(at("poverty"))),
            international: at("foreignBorn"),
            lowTax: STATE_NO_INCOME_TAX.has(code) ? 1 : STATE_HIGH_INCOME_TAX.has(code) ? 0 : 0.5,
            career: mean(at("income"), not(at("jobless"))),
            health: not(at("uninsured")),
            calmGround: calmGround(countryFactsFor(`countries.usa.${code}`)),
        },
        indices: toIndices({
            income: at("income"), education: at("degree"), safety: not(at("homicide")), health: not(at("uninsured")),
            internet: at("internet"), unemployment: not(at("jobless")), air: not(at("aqi")), inequality: not(at("gini")),
            transportPublic: at("transit"), societyInternational: at("foreignBorn"), remoteWork: at("fromHome"), commuteTime: not(at("commute")),
        }),
        // States are ranked among themselves, so the figure is placed around the
        // country's own rating to stay comparable with the other cards.
        live100: known(own) && known(usa.live100) ? Math.round(100 * clamp01((usa.live100 + (own - 50) * 0.4) / 100)) : null,
    };
}

const profiles = new Map<string, PlaceProfile>();
for (const code of Object.keys(entityByCode)) profiles.set(`countries.${code}`, countryProfile(code));
for (const state of usStates) profiles.set(state.key, stateProfile(state.key.slice(-2), profiles.get("countries.usa")!));

export const profileFor = (key: string): PlaceProfile | undefined => profiles.get(key);

const STATE_NAMES_RU: Record<string, string> = {
    al: "Алабама", ak: "Аляска", az: "Аризона", ar: "Арканзас", ca: "Калифорния", co: "Колорадо", ct: "Коннектикут",
    de: "Делавэр", dc: "Вашингтон (округ Колумбия)", fl: "Флорида", ga: "Джорджия", hi: "Гавайи", id: "Айдахо",
    il: "Иллинойс", in: "Индиана", ia: "Айова", ks: "Канзас", ky: "Кентукки", la: "Луизиана", me: "Мэн", md: "Мэриленд",
    ma: "Массачусетс", mi: "Мичиган", mn: "Миннесота", ms: "Миссисипи", mo: "Миссури", mt: "Монтана", ne: "Небраска",
    nv: "Невада", nh: "Нью-Гэмпшир", nj: "Нью-Джерси", nm: "Нью-Мексико", ny: "Нью-Йорк", nc: "Северная Каролина",
    nd: "Северная Дакота", oh: "Огайо", ok: "Оклахома", or: "Орегон", pa: "Пенсильвания", ri: "Род-Айленд",
    sc: "Южная Каролина", sd: "Южная Дакота", tn: "Теннесси", tx: "Техас", ut: "Юта", vt: "Вермонт", va: "Вирджиния",
    wa: "Вашингтон (штат)", wv: "Западная Вирджиния", wi: "Висконсин", wy: "Вайоминг",
};

export function placeName(entity: Pick<CountryEntity, "key" | "fallbackName">, locale: string) {
    const code = entity.key.split(".").at(-1)!;
    const russian = locale.startsWith("ru");
    if (entity.key.startsWith("countries.usa.")) return (russian && STATE_NAMES_RU[code]) || entity.fallbackName;
    return countryMeta[code]?.[russian ? "ru" : "en"] ?? entity.fallbackName;
}
