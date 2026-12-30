import { computed, shallowRef, toValue, watch, type MaybeRefOrGetter, type Ref } from "vue";
import type { FlatGeoZone, FlatGeoZonesResponse } from "~~/shared/contracts/flatGeo";
import { mapColor } from "~/utils/flats/mapContent";

const EMPTY_RESPONSE: FlatGeoZonesResponse = {
  districtZones: [],
  regionZones: [],
  microdistrictMarkers: [],
  mahallaMarkers: [],
  quarterMarkers: [],
  quartalMarkers: [],
  areaZones: [],
  zoneMarkers: [],
  metroStations: [],
  parks: [],
  shoppingMalls: [],
  universities: [],
  schools: [],
  residentialComplexes: [],
  airports: [],
  railwayStations: [],
  busStations: [],
  transportStops: [],
  parkings: [],
  cityZone: null,
};

const CACHE_TTL_MS = 5 * 60_000;
const CACHE_MAX_ENTRIES = 12;
type CatalogEntry = { data: Ref<FlatGeoZonesResponse>; loadedAt: number; pending?: Promise<void> };
const cache = new Map<string, CatalogEntry>();

function emptyResponse(): FlatGeoZonesResponse {
  return {
    districtZones: [],
    regionZones: [],
    microdistrictMarkers: [],
    mahallaMarkers: [],
    quarterMarkers: [],
    quartalMarkers: [],
    areaZones: [],
    zoneMarkers: [],
    metroStations: [],
    parks: [],
    shoppingMalls: [],
    universities: [],
    schools: [],
    residentialComplexes: [],
    airports: [],
    railwayStations: [],
    busStations: [],
    transportStops: [],
    parkings: [],
    cityZone: null,
  };
}

function validBoundary(value: unknown): FlatGeoZone["boundary"] {
  if (!value || typeof value !== "object") return null;
  const boundary = value as { type?: unknown; coordinates?: unknown };
  if (boundary.type !== "Polygon" && boundary.type !== "MultiPolygon") return null;
  const validRing = (ring: unknown): boolean => Array.isArray(ring) && ring.length >= 4
    && ring.every((point) => Array.isArray(point) && point.length >= 2
      && typeof point[0] === "number" && Number.isFinite(point[0]) && Math.abs(point[0]) <= 180
      && typeof point[1] === "number" && Number.isFinite(point[1]) && Math.abs(point[1]) <= 90)
    && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1];
  const validPolygon = (polygon: unknown): boolean => Array.isArray(polygon) && polygon.length > 0 && polygon.every(validRing);
  const valid = boundary.type === "Polygon" ? validPolygon(boundary.coordinates)
    : Array.isArray(boundary.coordinates) && boundary.coordinates.length > 0 && boundary.coordinates.every(validPolygon);
  if (!valid) return null;
  return { type: boundary.type, coordinates: boundary.coordinates };
}

function optionalColor(value: unknown): string | undefined {
  return typeof value === "string" && /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value)
    ? value
    : undefined;
}

function stringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const values = value.map((item) => String(item || "").trim()).filter(Boolean);
  return values.length ? values : undefined;
}

function normalizeZone(value: unknown): FlatGeoZone | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const name = String(raw.name || "").trim();
  const lat = raw.lat;
  const lng = raw.lng;
  if (!name || typeof lat !== "number" || typeof lng !== "number"
    || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return {
    id: String(raw.id || `${raw.type || "zone"}:${name}`),
    parentId: raw.parentId == null ? null : String(raw.parentId),
    type: String(raw.type || ""),
    name,
    label: String(raw.label || name),
    lat,
    lng,
    radiusM: typeof raw.radiusM === "number" && Number.isFinite(raw.radiusM) && raw.radiusM > 0 ? raw.radiusM : 400,
    color: mapColor(raw.color),
    boundary: validBoundary(raw.boundary),
    ...(typeof raw.mode === "string" && raw.mode.trim() ? { mode: raw.mode.trim() } : {}),
    ...(stringArray(raw.routeRefs) ? { routeRefs: stringArray(raw.routeRefs) } : {}),
    ...(optionalColor(raw.lineColor) ? { lineColor: optionalColor(raw.lineColor) } : {}),
    ...(stringArray(raw.lineColors)?.map(optionalColor).filter((color): color is string => Boolean(color)).length
      ? { lineColors: stringArray(raw.lineColors)!.map(optionalColor).filter((color): color is string => Boolean(color)) }
      : {}),
  };
}

function normalizeGroup(value: unknown): FlatGeoZone[] {
  return Array.isArray(value)
    ? value.map(normalizeZone).filter((zone): zone is FlatGeoZone => Boolean(zone))
    : [];
}

function normalizeResponse(value: unknown): FlatGeoZonesResponse {
  const raw = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const mahallas = normalizeGroup(raw.mahallaMarkers);
  const quartals = normalizeGroup(raw.quartalMarkers);
  const areas = normalizeGroup(raw.areaZones);
  const zones = normalizeGroup(raw.zoneMarkers);
  return {
    districtZones: normalizeGroup(raw.districtZones),
    regionZones: normalizeGroup(raw.regionZones),
    microdistrictMarkers: normalizeGroup(raw.microdistrictMarkers),
    mahallaMarkers: mahallas.length ? mahallas : quartals,
    quarterMarkers: normalizeGroup(raw.quarterMarkers),
    quartalMarkers: quartals.length ? quartals : mahallas,
    areaZones: areas,
    zoneMarkers: zones.length ? zones : areas,
    metroStations: normalizeGroup(raw.metroStations),
    parks: normalizeGroup(raw.parks),
    shoppingMalls: normalizeGroup(raw.shoppingMalls),
    universities: normalizeGroup(raw.universities),
    schools: normalizeGroup(raw.schools),
    residentialComplexes: normalizeGroup(raw.residentialComplexes),
    airports: normalizeGroup(raw.airports),
    railwayStations: normalizeGroup(raw.railwayStations),
    busStations: normalizeGroup(raw.busStations),
    transportStops: normalizeGroup(raw.transportStops),
    parkings: normalizeGroup(raw.parkings),
    cityZone: normalizeZone(raw.cityZone),
  };
}

function cacheKey(country: string, city: string, locale: string): string {
  return `${country}\u0000${city}\u0000${locale}`;
}

function getEntry(key: string) {
  const existing = cache.get(key);
  if (existing) {
    cache.delete(key);
    cache.set(key, existing);
    return existing;
  }
  const entry: CatalogEntry = { data: shallowRef<FlatGeoZonesResponse>(emptyResponse()), loadedAt: 0 };
  cache.set(key, entry);
  while (cache.size > CACHE_MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
  return entry;
}

type RawGeoCity = Partial<FlatGeoZonesResponse>;
const rawResponses = new Map<string, { at: number; response: Promise<RawGeoCity> }>();

/**
 * The city's zones as the server sent them. The filters, the zone lists and the
 * map all need the same few hundred KB, so they share one request.
 */
export function fetchGeoCity(country: string, city: string, locale: string): Promise<RawGeoCity> {
  const key = cacheKey(country, city, locale);
  const existing = rawResponses.get(key);
  if (existing && Date.now() - existing.at < CACHE_TTL_MS) return existing.response;

  const response = $fetch<RawGeoCity>("/flats-geo-city", {
    params: { country, city, ...(locale ? { locale } : {}) },
    timeout: 15_000,
  });
  rawResponses.delete(key);
  rawResponses.set(key, { at: Date.now(), response });
  response.catch(() => {
    if (rawResponses.get(key)?.response === response) rawResponses.delete(key);
  });
  while (rawResponses.size > CACHE_MAX_ENTRIES) {
    const oldest = rawResponses.keys().next().value;
    if (oldest === undefined) break;
    rawResponses.delete(oldest);
  }
  return response;
}

function load(key: string, country: string, city: string, locale: string): void {
  const entry = getEntry(key);
  if (entry.pending || (entry.loadedAt > 0 && Date.now() - entry.loadedAt < CACHE_TTL_MS)) return;
  if (typeof $fetch !== "function") return;

  entry.pending = fetchGeoCity(country, city, locale)
    .then((value) => {
      entry.data.value = normalizeResponse(value);
      entry.loadedAt = Date.now();
    })
    .catch(() => {
      entry.data.value = EMPTY_RESPONSE;
    })
    .finally(() => {
      entry.pending = undefined;
    });
}

export function useGeoCityCatalog(
  country: MaybeRefOrGetter<string>,
  city: MaybeRefOrGetter<string>,
  locale: MaybeRefOrGetter<string> = "",
) {
  const countryValue = computed(() => String(toValue(country) || "").trim().toUpperCase());
  const cityValue = computed(() => String(toValue(city) || "").trim());
  const localeValue = computed(() => String(toValue(locale) || "").trim());
  const key = computed(() => cacheKey(countryValue.value, cityValue.value, localeValue.value));

  watch(
    [countryValue, cityValue, localeValue],
    () => {
      if (!countryValue.value || !cityValue.value) return;
      load(key.value, countryValue.value, cityValue.value, localeValue.value);
    },
    { immediate: true },
  );

  const data = computed(() => getEntry(key.value).data.value);
  const allZones = computed(() => [
    ...data.value.districtZones,
    ...data.value.regionZones,
    ...data.value.microdistrictMarkers,
    ...data.value.mahallaMarkers,
    ...data.value.quarterMarkers,
    ...data.value.zoneMarkers,
    ...data.value.metroStations,
    ...data.value.parks,
    ...data.value.shoppingMalls,
    ...data.value.universities,
    ...data.value.schools,
    ...data.value.residentialComplexes,
    ...data.value.airports,
    ...data.value.railwayStations,
    ...data.value.busStations,
    ...data.value.transportStops,
    ...data.value.parkings,
  ]);

  return {
    data,
    allZones,
    districtZones: computed(() => data.value.districtZones),
    regionZones: computed(() => data.value.regionZones),
    microdistrictMarkers: computed(() => data.value.microdistrictMarkers),
    mahallaMarkers: computed(() => data.value.mahallaMarkers),
    quarterMarkers: computed(() => data.value.quarterMarkers),
    quartalMarkers: computed(() => data.value.quartalMarkers),
    areaZones: computed(() => data.value.areaZones),
    zoneMarkers: computed(() => data.value.zoneMarkers),
    metroStations: computed(() => data.value.metroStations),
    universityZones: computed(() => data.value.universities),
    shoppingMallZones: computed(() => data.value.shoppingMalls),
    parkZones: computed(() => data.value.parks),
    schoolZones: computed(() => data.value.schools),
    residentialComplexZones: computed(() => data.value.residentialComplexes),
    airportZones: computed(() => data.value.airports),
    railwayStationZones: computed(() => data.value.railwayStations),
    busStationZones: computed(() => data.value.busStations),
    transportStopZones: computed(() => data.value.transportStops),
    parkingZones: computed(() => data.value.parkings),
    cityZone: computed(() => data.value.cityZone),
  };
}
