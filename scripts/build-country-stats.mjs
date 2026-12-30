// Collects the public statistics behind the country quiz into one committed
// file: app/utils/quizzes/country/countryStats.json.
//
//   node scripts/build-country-stats.mjs
//
// Every source is open and needs no key. They are annual series, so a refresh
// once or twice a year is enough; the page itself never waits for them.
//   World Bank   economy, health, governance, land, cities, migration
//   World Bank CCKP (CRU/ERA5)  monthly temperature and humidity 1991-2020
//   WHO GHO      road deaths
//   UN SDG       convenient public transport, social protection
//   IMF          government revenue (stands in for the overall tax burden)
//   Wikidata     highest point (CC0)
//   US Census    ACS 1-year summary files, by state
//   CDC          homicide deaths, by state
//   US EPA       annual air quality, by county
import { readFile, writeFile } from 'node:fs/promises';
import { inflateRawSync } from 'node:zlib';

const ROOT = new URL('../', import.meta.url);
const OUT = new URL('app/utils/quizzes/country/countryStats.json', ROOT);
const ACS_YEAR = 2024;
const AQI_YEAR = 2024;

// Names the platform's own data does not follow the way the quiz writes them.
const ISO2_BY_KEY = {
  uk: 'GB', usa: 'US', uae: 'AE', czechia: 'CZ', macao: 'MO', hong_kong: 'HK', ivory_coast: 'CI',
  turkey: 'TR', palestine: 'PS', myanmar: 'MM', us_virgin_islands: 'VI', bosnia_and_herzegovina: 'BA',
  trinidad_and_tobago: 'TT', isle_of_man: 'IM',
};
const RU_NAME = {
  KG: 'Кыргызстан', HK: 'Гонконг', MO: 'Макао', PS: 'Палестина', MM: 'Мьянма', US: 'США', AE: 'ОАЭ', KR: 'Южная Корея', ZA: 'ЮАР',
  BM: 'Бермуды', KY: 'Каймановы острова', VI: 'Виргинские острова (США)', SB: 'Соломоновы Острова', IM: 'Остров Мэн',
  SC: 'Сейшелы', DO: 'Доминикана', CI: 'Кот-д’Ивуар', PG: 'Папуа — Новая Гвинея',
};
const EN_NAME = { HK: 'Hong Kong', MO: 'Macao', PS: 'Palestine', MM: 'Myanmar', TR: 'Turkey', CI: 'Ivory Coast' };

// Places the international tables skip. Channel Islands rates stand for Jersey
// and Guernsey; the rest are rounded reference figures (area, population,
// largest city, capital). What nobody publishes stays absent, and the quiz
// treats it as unknown instead of guessing.
const SAME_RATES_AS = { JEY: 'CHI', GGY: 'CHI' };
const REFERENCE = {
  TWN: { area: 35410, population: 23400000, urban: 80, largestCity: 4500000, life: 80.2, homicide: 0.8, internet: 95, unemployment: 3.4, gini: 34, forest: 60, migrants: 3.5 },
  JEY: { area: 120, population: 103000, largestCity: 35000, peak: 143 },
  GGY: { area: 65, population: 64000, largestCity: 19000 },
  IMN: { largestCity: 28000 }, GIB: { largestCity: 33000, peak: 426, area: 7, forest: 0 },
  BMU: { largestCity: 10000, peak: 79 }, CYM: { largestCity: 40000, peak: 43 }, VIR: { largestCity: 52000 },
  CYP: { largestCity: 270000 }, LUX: { largestCity: 134000 }, MLT: { largestCity: 210000 }, SVN: { largestCity: 290000 },
  ISL: { largestCity: 230000 }, SLB: { largestCity: 130000 }, BHS: { largestCity: 280000 }, GRD: { largestCity: 39000 },
  SYC: { largestCity: 28000 }, MDV: { largestCity: 212000 }, AND: { largestCity: 23000 }, GUY: { largestCity: 200000 },
  BLZ: { largestCity: 62000 }, BRN: { largestCity: 100000 }, XKX: { largestCity: 227000, area: 10887, forest: 44, urban: 50 },
  HKG: { transit: 95, forest: 25 }, MAC: { forest: 0 },
};
const CAPITAL = {
  ISR: [31.77, 35.22], TWN: [25.03, 121.56], HKG: [22.3, 114.17], MAC: [22.2, 113.55], PSE: [31.9, 35.2],
  JEY: [49.19, -2.1], GGY: [49.46, -2.54], GIB: [36.14, -5.35],
};
// CDC has no crude rate for the capital district: 187 police-recorded killings in 2024.
const STATE_HOMICIDE = { dc: 26.6 };
const CCKP_CODE = { XKX: 'KSV' };

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function get(url, kind = 'json') {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(60_000), headers: { 'user-agent': 'Mozilla/5.0 (country-stats)' } });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return kind === 'json' ? await response.json() : kind === 'text' ? await response.text() : Buffer.from(await response.arrayBuffer());
    } catch (error) {
      if (attempt === 3) throw new Error(`${url}: ${error.message}`, { cause: error });
      await sleep(1500 * attempt);
    }
  }
}
const round = (value, digits = 2) => (Number.isFinite(value) ? Number(value.toFixed(digits)) : undefined);

// ---- countries ------------------------------------------------------------

const WORLD_BANK = {
  gdp: 'NY.GDP.PCAP.CD', gdpPpp: 'NY.GDP.PCAP.PP.CD', education: 'SE.XPD.TOTL.GD.ZS', hci: 'HD.HCI.OVRL',
  life: 'SP.DYN.LE00.IN', homicide: 'VC.IHR.PSRC.P5', internet: 'IT.NET.USER.ZS', unemployment: 'SL.UEM.TOTL.ZS',
  pm25: 'EN.ATM.PM25.MC.M3', gini: 'SI.POV.GINI', healthSpend: 'SH.XPD.CHEX.PC.CD', physicians: 'SH.MED.PHYS.ZS',
  beds: 'SH.MED.BEDS.ZS', forest: 'AG.LND.FRST.ZS', area: 'AG.LND.TOTL.K2', migrants: 'SM.POP.TOTL.ZS',
  population: 'SP.POP.TOTL', urban: 'SP.URB.TOTL.IN.ZS', largestCity: 'EN.URB.LCTY', voice: 'GOV_WGI_VA_EST',
  law: 'GOV_WGI_RL_EST', regulation: 'GOV_WGI_RQ_EST', effectiveness: 'GOV_WGI_GE_EST', stability: 'GOV_WGI_PV_EST',
  rents: 'NY.GDP.TOTL.RT.ZS',
};

async function worldBank() {
  const out = {};
  await Promise.all(Object.entries(WORLD_BANK).map(async ([name, code]) => {
    const [, rows] = await get(`https://api.worldbank.org/v2/country/all/indicator/${code}?format=json&per_page=400&mrnev=1`);
    for (const row of rows) if (row.value != null) (out[row.countryiso3code] ||= {})[name] = Number(row.value);
  }));
  return out;
}

async function climate(iso3) {
  const codes = [...iso3].map((code) => CCKP_CODE[code] || code);
  const own = Object.fromEntries([...iso3].map((code) => [CCKP_CODE[code] || code, code]));
  const out = {};
  const chunks = [];
  for (let at = 0; at < codes.length; at += 40) chunks.push(codes.slice(at, at + 40));
  for (const chunk of chunks) {
    const { data } = await get(`https://cckpapi.worldbank.org/cckp/v1/era5-x0.25_climatology_tas,hurs_climatology_monthly_1991-2020_mean_historical_era5_x0.25_mean/${chunk.join(',')}?_format=json`);
    for (const code of chunk) {
      const temperature = Object.values(data?.tas?.[code] || {}).map(Number);
      const humidity = Object.values(data?.hurs?.[code] || {}).map(Number);
      if (temperature.length !== 12) continue;
      const hottest = Math.max(...temperature);
      out[own[code]] = { hot: round(hottest, 1), cold: round(Math.min(...temperature), 1), humid: round(humidity[temperature.indexOf(hottest)], 0) };
    }
  }
  return out;
}

async function sdg(series, m49, pick) {
  const out = {};
  for (let page = 1, pages = 1; page <= pages; page += 1) {
    const body = await get(`https://unstats.un.org/sdgapi/v1/sdg/Series/Data?seriesCode=${series}&pageSize=1000&page=${page}`);
    pages = body.totalPages;
    for (const row of body.data) {
      const code = m49.get(String(Number(row.geoAreaCode)));
      const value = Number(row.value);
      if (code && Number.isFinite(value) && pick(row.dimensions || {})) (out[code] ||= []).push({ year: row.timePeriodStart, value });
    }
  }
  return Object.fromEntries(Object.entries(out).map(([code, rows]) => {
    const latest = Math.max(...rows.map((row) => row.year));
    const values = rows.filter((row) => row.year === latest).map((row) => row.value);
    return [code, values.reduce((sum, value) => sum + value, 0) / values.length];
  }));
}

async function who(series) {
  const { value } = await get(`https://ghoapi.azureedge.net/api/${series}`);
  const out = {};
  for (const row of value) {
    if (row.SpatialDimType !== 'COUNTRY' || row.NumericValue == null || (row.Dim1 && row.Dim1 !== 'SEX_BTSX')) continue;
    const known = out[row.SpatialDim];
    if (!known || known.year < row.TimeDim) out[row.SpatialDim] = { year: row.TimeDim, value: row.NumericValue };
  }
  return Object.fromEntries(Object.entries(out).map(([code, row]) => [code, row.value]));
}

async function imf(series) {
  const { values } = await get(`https://www.imf.org/external/datamapper/api/v1/${series}`);
  const year = new Date().getFullYear();
  return Object.fromEntries(Object.entries(values[series]).map(([code, points]) => {
    const latest = Object.keys(points).filter((key) => Number(key) < year).sort().at(-1);
    return [code === 'UVK' ? 'XKX' : code, points[latest]];
  }));
}

async function highestPoints() {
  const query = 'SELECT ?iso (MAX(?e) AS ?m) WHERE { ?c wdt:P297 ?iso; p:P610/ps:P610 ?p. ?p p:P2044/psn:P2044/wikibase:quantityAmount ?e } GROUP BY ?iso';
  const body = await get(`https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(query)}`);
  return Object.fromEntries(body.results.bindings.map((row) => [row.iso.value, Number(row.m.value)]));
}

// ---- US states ------------------------------------------------------------

const FIPS = { al: '01', ak: '02', az: '04', ar: '05', ca: '06', co: '08', ct: '09', de: '10', dc: '11', fl: '12', ga: '13', hi: '15', id: '16', il: '17', in: '18', ia: '19', ks: '20', ky: '21', la: '22', me: '23', md: '24', ma: '25', mi: '26', mn: '27', ms: '28', mo: '29', mt: '30', ne: '31', nv: '32', nh: '33', nj: '34', nm: '35', ny: '36', nc: '37', nd: '38', oh: '39', ok: '40', or: '41', pa: '42', ri: '44', sc: '45', sd: '46', tn: '47', tx: '48', ut: '49', vt: '50', va: '51', wa: '53', wv: '54', wi: '55', wy: '56' };

async function acsTable(table) {
  const text = await get(`https://www2.census.gov/programs-surveys/acs/summary_file/${ACS_YEAR}/table-based-SF/data/1YRData/acsdt1y${ACS_YEAR}-${table}.dat`, 'text');
  const lines = text.split('\n');
  const header = lines[0].trim().split('|');
  const out = {};
  for (const line of lines) {
    if (!line.startsWith('0400000US')) continue;
    const cells = line.trim().split('|');
    out[cells[0].slice(9)] = (column) => Number(cells[header.indexOf(`${table.toUpperCase()}_E${String(column).padStart(3, '0')}`)]);
  }
  return out;
}

async function states() {
  const names = ['b19013', 'b19083', 'b15003', 'b28002', 'b23025', 'b17001', 'b27010', 'b08301', 'b08013', 'b05002', 'c16001'];
  const table = Object.fromEntries(await Promise.all(names.map(async (name) => [name, await acsTable(name)])));
  const out = {};
  for (const [code, fips] of Object.entries(FIPS)) {
    const at = (name, column) => table[name][fips]?.(column) ?? NaN;
    const share = (name, columns, total = 1) => (100 * columns.reduce((sum, column) => sum + at(name, column), 0)) / at(name, total);
    out[code] = {
      income: round(at('b19013', 1), 0), gini: round(at('b19083', 1), 3), degree: round(share('b15003', [22, 23, 24, 25]), 1),
      internet: round(share('b28002', [4]), 1), unemployment: round(share('b23025', [5], 3), 1), poverty: round(share('b17001', [2]), 1),
      uninsured: round(share('b27010', [17, 33, 50, 66]), 1), transit: round(share('b08301', [10]), 1),
      driveAlone: round(share('b08301', [3]), 1), fromHome: round(share('b08301', [21]), 1),
      commute: round(at('b08013', 1) / (at('b08301', 1) - at('b08301', 21)), 1),
      foreignBorn: round(share('b05002', [13]), 1), englishOnly: round(share('c16001', [2]), 1),
    };
  }
  return out;
}

async function stateHomicide() {
  const rows = await get(`https://data.cdc.gov/resource/489q-934x.json?$where=${encodeURIComponent("cause_of_death='Homicide'")}`);
  const yearly = rows
    .filter((row) => /12 months/i.test(row.time_period || '') && /crude/i.test(row.rate_type || ''))
    .sort((left, right) => right.year_and_quarter.localeCompare(left.year_and_quarter));
  // The newest quarters arrive state by state, so each state takes its own latest.
  return (name) => {
    const column = `rate_${name.toLowerCase().replace(/ /g, '_')}`;
    return Number(yearly.find((row) => row[column])?.[column]);
  };
}

function unzipFirst(buffer) {
  const end = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  const directory = buffer.readUInt32LE(end + 16);
  const size = buffer.readUInt32LE(directory + 20);
  const local = buffer.readUInt32LE(directory + 42);
  const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
  return inflateRawSync(buffer.subarray(start, start + size)).toString('utf8');
}

async function stateAir() {
  const csv = unzipFirst(await get(`https://aqs.epa.gov/aqsweb/airdata/annual_aqi_by_county_${AQI_YEAR}.zip`, 'buffer'));
  const [head, ...rows] = csv.trim().split(/\r?\n/).map((line) => line.split(',').map((cell) => cell.replace(/"/g, '')));
  const median = head.indexOf('Median AQI');
  const out = {};
  for (const row of rows) (out[row[0]] ||= []).push(Number(row[median]));
  return Object.fromEntries(Object.entries(out).map(([name, values]) => [name, round(values.reduce((a, b) => a + b, 0) / values.length, 1)]));
}

// ---- assemble -------------------------------------------------------------

const [countriesSource, statesSource] = await Promise.all(['countries.ts', 'usStates.ts']
  .map((name) => readFile(new URL(`app/utils/quizzes/country/${name}`, ROOT), 'utf8')));
const quizCountries = [...countriesSource.matchAll(/^ {4}country\("([a-z_]+)"/gm)].map((match) => match[1]);
if (quizCountries.length < 100) throw new Error(`Only ${quizCountries.length} countries found in countries.ts: its format has changed`);
const stateNames = Object.fromEntries([...statesSource.matchAll(/code: "(\w\w)", fallbackName: "([^"]+)"/g)].map((match) => [match[1], match[2]]));

const names = { en: new Intl.DisplayNames('en', { type: 'region' }), ru: new Intl.DisplayNames('ru', { type: 'region' }) };
// One public table carries the ISO2 / ISO3 / M49 codes together.
const codes = await get('https://raw.githubusercontent.com/lukes/ISO-3166-Countries-with-Regional-Codes/master/all/all.json');
const iso2ByName = new Map([...codes.map((row) => row['alpha-2']), 'XK'].map((code) => [names.en.of(code).toLowerCase(), code]));
const iso2Of = (key) => ISO2_BY_KEY[key] || iso2ByName.get(key.replaceAll('_', ' '));
const unknown = quizCountries.filter((key) => !iso2Of(key));
if (unknown.length) throw new Error(`No ISO code for: ${unknown.join(', ')}`);

const inEurope = new Set([...codes.filter((row) => row.region === 'Europe').map((row) => row['alpha-2']), 'XK']);
const iso3Of = Object.fromEntries(codes.map((row) => [row['alpha-2'], row['alpha-3']]));
iso3Of.XK = 'XKX';
const m49 = new Map(codes.map((row) => [String(Number(row['country-code'])), row['alpha-3']]));
const wanted = new Set(quizCountries.map((key) => iso3Of[iso2Of(key)]));

const [wb, weather, roads, killings, transit, protection, revenue, gdp, gdpPpp, jobless, peaks, capitals, stateStats, homicide, air] = await Promise.all([
  worldBank(), climate(wanted), who('RS_198'), who('VIOLENCE_HOMICIDERATE'),
  sdg('SP_TRN_PUBL', m49, () => true),
  sdg('SI_COV_BENFTS', m49, (dimensions) => !dimensions.Sex || dimensions.Sex === 'BOTHSEX'),
  imf('GGR_G01_GDP_PT'), imf('NGDPDPC'), imf('PPPPC'), imf('LUR'), highestPoints(),
  get('https://api.worldbank.org/v2/country?format=json&per_page=400').then(([, rows]) => rows.filter((row) => row.capitalCity && row.latitude)),
  states(), stateHomicide(), stateAir(),
]);

const radians = (degrees) => (degrees * Math.PI) / 180;
function distanceKm(a, b) {
  const h = Math.sin(radians(b.lat - a.lat) / 2) ** 2 + Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(radians(b.lon - a.lon) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}
const capital = Object.fromEntries(capitals.map((row) => [row.id, { lat: Number(row.latitude), lon: Number(row.longitude) }]));
for (const [code, [lat, lon]] of Object.entries(CAPITAL)) capital[code] = { lat, lon };

const compact = (object) => Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined && !Number.isNaN(value)));
const countries = {};
for (const key of quizCountries) {
  const iso2 = iso2Of(key);
  const iso3 = iso3Of[iso2];
  const known = { gdp: gdp[iso3], gdpPpp: gdpPpp[iso3], unemployment: jobless[iso3], homicide: killings[iso3] };
  const bank = { ...known, ...wb[SAME_RATES_AS[iso3]], ...REFERENCE[iso3], ...wb[iso3] };
  const here = capital[iso3];
  countries[key] = compact({
    iso2, en: EN_NAME[iso2] || names.en.of(iso2), ru: RU_NAME[iso2] || names.ru.of(iso2), europe: inEurope.has(iso2) || undefined,
    ...Object.fromEntries(Object.entries(bank).map(([name, value]) => [name, round(value, Math.abs(value) >= 1000 ? 0 : 2)])),
    ...weather[iso3], roads: round(roads[iso3], 1), transit: round(transit[iso3] ?? REFERENCE[iso3]?.transit, 1), protection: round(protection[iso3], 1),
    revenue: round(revenue[iso3], 1), peak: round(peaks[iso2] ?? REFERENCE[iso3]?.peak, 0),
    neighbours: here ? Object.entries(capital).filter(([code, place]) => code !== iso3 && distanceKm(here, place) <= 1500).length : undefined,
  });
}
const usStates = Object.fromEntries(Object.entries(stateStats).map(([code, row]) => [code, compact({
  ...row, homicide: round(homicide(stateNames[code] || '') || STATE_HOMICIDE[code], 1), aqi: air[code === 'dc' ? 'District Of Columbia' : stateNames[code]],
})]));

await writeFile(OUT, `${JSON.stringify({ updated: new Date().toISOString().slice(0, 10), countries, states: usStates }).replaceAll('},"', '},\n"')}\n`);
const fields = [...new Set(Object.values(countries).flatMap(Object.keys))];
console.log(`countries ${quizCountries.length}, states ${Object.keys(usStates).length}`);
for (const field of fields) {
  const missing = quizCountries.filter((key) => countries[key][field] === undefined);
  if (missing.length) console.log(`  missing ${field}: ${missing.length} ${missing.slice(0, 60).join(' ')}`);
}
console.log('  state fields missing:', Object.entries(usStates).flatMap(([code, row]) => ['homicide', 'aqi', 'income', 'transit', 'englishOnly', 'uninsured', 'commute'].filter((name) => row[name] === undefined).map((name) => `${code}.${name}`)).join(' ') || 'none');
