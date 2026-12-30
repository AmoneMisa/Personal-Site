import { computed, ref, toValue, watch, type MaybeRefOrGetter } from "vue";
import type { FlatSort } from "~/types/flats";
import { useGeoCityCatalog } from "./useGeoCityCatalog";
import { SOCIAL_FLAT_SOURCES } from "./flatSources";
import { districtForZone } from "~/utils/flats/zoneHierarchy";
import { DEFAULT_SEARCH_RADIUS_M, normalizeSearchCenter, normalizeSearchRadius, type SearchRadiusCenter } from "~/utils/flats/searchRadius";

const MAP_ZONE_TYPES = new Set(["microdistrict", "mahalla", "local_area", "development_area"]);

export interface UseFlatFiltersOptions {
  locale?: MaybeRefOrGetter<string>;
}

export function useFlatFilters(options: UseFlatFiltersOptions = {}) {
  const selectedCountries = ref<string[]>([]);
  // The backend still accepts a `countries` CSV for compatibility, but the housing
  // UI is intentionally single-country. Keep the public ref array-shaped so the
  // existing route/meta contracts do not need a parallel API, while rejecting the
  // multi-select state Nuxt UI can otherwise produce. USelectMenu emits a primitive
  // value in single-select mode, so normalize both that runtime shape and the array
  // shape used by route/meta restoration before collapsing to one country.
  const countries = computed<string[]>({
    get: () => selectedCountries.value,
    set: (values) => {
      const rawValues = Array.isArray(values) ? values : [values];
      const normalized = [...new Set(rawValues.map((value) => String(value).trim().toUpperCase()).filter(Boolean))];
      if (!normalized.length) return;
      const current = selectedCountries.value[0];
      const next = normalized.find((value) => value !== current) || normalized[0];
      if (next) selectedCountries.value = [next];
    },
  });
  const city = ref("");
  const region = ref("");
  const district = ref("");
  const microdistrict = ref("");
  const quartal = ref("");
  const mapArea = ref("");
  const propertyType = ref("any");
  const dealType = ref("any");
  const agency = ref("any");
  const petFriendly = ref(false);
  const roomOnlyFilter = ref(false);
  const onlyWithPhotos = ref(false);
  // Listing-line toggles: only green listings, and hiding red ones.
  const trustedOnly = ref(false);
  const hideDanger = ref(false);
  // Owner collection: one advertiser's listings, by opaque owner key.
  const owner = ref("");
  const childrenRequired = ref(false);
  const newBuildingOnly = ref(false);
  const dishwasherOnly = ref(false);
  const airConditionerOnly = ref(false);
  const parkingOnly = ref(false);
  const internetOnly = ref(false);
  const gasOnly = ref(false);
  const balconyOnly = ref(false);
  const terraceOnly = ref(false);
  const privateYardOnly = ref(false);
  const noElevatorOnly = ref(false);
  const noDepositOnly = ref(false);
  const communalIncludedOnly = ref(false);
  const noCommissionOnly = ref(false);
  const tvOnly = ref(false);
  const microwaveOnly = ref(false);
  const ovenOnly = ref(false);
  const bidetOnly = ref(false);
  const walkInClosetOnly = ref(false);
  const bathtubOnly = ref(false);
  const showerOnly = ref(false);
  const euroLayoutOnly = ref(false);
  const commissionPercentMin = ref<number>();
  const commissionPercentMax = ref<number>();
  const sort = ref<FlatSort>("newest");
  const audience = ref("any");
  // Several stations can be picked at once; the filter reads as a union
  // ("near any of these"). Kept array-shaped even for one station so the map,
  // the select and the URL all speak the same shape.
  const metro = ref<string[]>([]);
  // Directional restriction around the selected stations, in degrees clockwise
  // from north (270 = due west). Both unset means the whole circle. Membership
  // is evaluated by the backend/database; the browser only edits/draws the arc.
  const metroBearingFrom = ref<number>();
  const metroBearingTo = ref<number>();
  const priceMin = ref<number>();
  const priceMax = ref<number>();
  const roomsMin = ref<number>();
  const roomsMax = ref<number>();
  const bedroomsMin = ref<number>();
  const bedroomsMax = ref<number>();
  const areaMin = ref<number>();
  const areaMax = ref<number>();
  const pricePerSqmMin = ref<number>();
  const pricePerSqmMax = ref<number>();
  const metroMaxM = ref<number>();
  const nearbyKind = ref("");
  const nearbyMaxM = ref<number>();
  const radiusCenter = ref<SearchRadiusCenter | null>(null);
  const selectedRadiusM = ref(DEFAULT_SEARCH_RADIUS_M);
  const radiusM = computed({
    get: () => selectedRadiusM.value,
    set: (value: number) => { selectedRadiusM.value = normalizeSearchRadius(value); },
  });
  const floorMin = ref<number>();
  const floorMax = ref<number>();
  const totalFloorsMin = ref<number>();
  const totalFloorsMax = ref<number>();
  const yearMin = ref<number>();
  const yearMax = ref<number>();
  const maxAgeDays = ref<number>();
  const displayCurrency = ref("USD");
  const query = ref("");
  const source = ref("");
  // Narrows the curated "custom" (Sites) bucket to specific site domains
  // (e.g. krisha.kz). Empty means "all curated sites".
  const customSites = ref<string[]>([]);
  const showAdvanced = ref(false);

  function clearMapZones() {
    microdistrict.value = "";
    quartal.value = "";
    mapArea.value = "";
  }

  function clearCityLocationFilters() {
    radiusCenter.value = null;
    radiusM.value = DEFAULT_SEARCH_RADIUS_M;
    region.value = "";
    district.value = "";
    metro.value = [];
    metroMaxM.value = undefined;
    metroBearingFrom.value = undefined;
    metroBearingTo.value = undefined;
    nearbyKind.value = "";
    nearbyMaxM.value = undefined;
    query.value = "";
  }

  // Structured map zones and the rest of the location block are scoped by the
  // selected country/city. Clear them synchronously so a debounced feed request
  // can never combine the new city with a district, metro radius or nearby rule
  // left over from the previous one. Route restore remains deterministic because
  // deserialize sets country/city first and restores the dependent values after.
  // Synchronous for a second reason: a saved search sets the country and then its
  // city, and a delayed reset wiped the city it had just restored.
  watch(selectedCountries, () => { city.value = ""; }, { flush: "sync" });
  watch(selectedCountries, clearMapZones, { flush: "sync" });
  watch(city, clearMapZones, { flush: "sync" });
  watch(selectedCountries, clearCityLocationFilters, { flush: "sync" });
  watch(city, clearCityLocationFilters, { flush: "sync" });
  // Selected sites don't necessarily apply to the new country -- drop them
  // rather than silently filtering to sites with zero listings there.
  watch(selectedCountries, () => { customSites.value = []; }, { flush: "sync" });

  watch(dealType, (value) => {
    if (value === "sale") {
      audience.value = "any";
      petFriendly.value = false;
      childrenRequired.value = false;
      roomOnlyFilter.value = false;
      return;
    }
    if (value === "longRent" || value === "shortRent" || value === "roomRent") {
      pricePerSqmMin.value = undefined;
      pricePerSqmMax.value = undefined;
    }
  });

  // FlatMap emits canonical geo names. The page's legacy handler writes non-district
  // selections into the free-text query ref, so absorb exact catalog zone names here
  // and convert them into structured filters before a feed request is built. This also
  // keeps shared URLs explicit (`microdistrict=`, `quartal=`, `area=`) instead of
  // accidentally routing a map click through Elasticsearch/full-text search.
  // Descendants are already scoped to the city by the server (see useGeoCityCatalog),
  // so no extra parentId check is needed here.
  const countryCode = computed(() => countries.value[0] || "");
  const geoLocale = computed(() => String(toValue(options.locale) || ""));
  const { allZones: geoZones } = useGeoCityCatalog(countryCode, city, geoLocale);
  const zonesById = computed(() => new Map(geoZones.value.map((zone) => [zone.id, zone])));
  const fineSelections = [
    { value: microdistrict, types: new Set(["microdistrict"]) },
    { value: quartal, types: new Set(["mahalla"]) },
    { value: mapArea, types: new Set(["local_area", "development_area"]) },
  ];
  const parentDistrict = (selection: typeof fineSelections[number]) => {
    const zone = geoZones.value.find((zone) => zone.name === selection.value.value && selection.types.has(zone.type));
    return zone ? districtForZone(zone, zonesById.value) : null;
  };
  watch([district, zonesById], ([name]) => {
    if (!name) return; // Removing a district restriction does not invalidate a finer filter.
    for (const selection of fineSelections) {
      const parent = parentDistrict(selection);
      if (selection.value.value && parent && parent !== name) selection.value.value = "";
    }
  }, { flush: "sync" });
  watch(fineSelections.map((selection) => selection.value), (next, previous) => {
    const changed = fineSelections.find((_, index) => next[index] && next[index] !== previous[index]);
    const parent = changed ? parentDistrict(changed) : null;
    if (parent) district.value = parent;
  }, { flush: "sync" });
  // Metro proximity can cross district borders, including for a single station.
  // Do not silently narrow its radius/union to the station's administrative parent.
  watch(query, (value) => {
    const name = value.trim();
    const country = countries.value[0];
    if (!name || !country || !city.value) return;
    const match = geoZones.value.find((entity) =>
      MAP_ZONE_TYPES.has(entity.type)
      && entity.name.toLocaleLowerCase() === name.toLocaleLowerCase(),
    );
    if (!match) return;

    clearMapZones();
    if (match.type === "microdistrict") microdistrict.value = match.name;
    else if (match.type === "mahalla") quartal.value = match.name;
    else mapArea.value = match.name;
    query.value = "";
  }, { flush: "sync" });

  function buildFeedParams(options: {
    limit: number;
    append: boolean;
    loadedCount: number;
    nextCursor: string | null;
    sources: string[];
  }): Record<string, string> {
    const params: Record<string, string> = { limit: String(options.limit) };
    const cursorSort = sort.value === "newest" || sort.value === "oldest";
    const saleOnly = dealType.value === "sale";
    const rentOnly = dealType.value === "longRent" || dealType.value === "shortRent" || dealType.value === "roomRent";
    if (options.append && cursorSort && options.nextCursor) params.cursor = options.nextCursor;
    else params.offset = String(options.append ? options.loadedCount : 0);
    if (countries.value.length) params.countries = countries.value[0]!;
    if (city.value) params.city = city.value;
    const center = normalizeSearchCenter(radiusCenter.value);
    if (center) {
      params.centerLat = String(center.lat);
      params.centerLng = String(center.lng);
      params.radiusM = String(radiusM.value);
    }
    if (region.value) params.region = region.value;
    if (district.value) params.district = district.value;
    if (microdistrict.value) params.microdistrict = microdistrict.value;
    if (quartal.value) params.quartal = quartal.value;
    if (mapArea.value) params.area = mapArea.value;
    if (propertyType.value !== "any") params.propertyType = propertyType.value;
    if (dealType.value !== "any") params.dealType = dealType.value;
    if (agency.value !== "any") params.agency = agency.value;
    if (priceMin.value != null) params.priceMin = String(priceMin.value);
    if (priceMax.value != null) params.priceMax = String(priceMax.value);
    if (priceMin.value != null || priceMax.value != null) params.priceCurrency = displayCurrency.value;
    if (dealType.value !== "longRent" && roomsMin.value != null) params.roomsMin = String(roomsMin.value);
    if (dealType.value !== "longRent" && roomsMax.value != null) params.roomsMax = String(roomsMax.value);
    if (bedroomsMin.value != null) params.bedroomsMin = String(bedroomsMin.value);
    if (bedroomsMax.value != null) params.bedroomsMax = String(bedroomsMax.value);
    if (areaMin.value != null) params.areaMin = String(areaMin.value);
    if (areaMax.value != null) params.areaMax = String(areaMax.value);
    if (!rentOnly && pricePerSqmMin.value != null) params.pricePerSqmMin = String(pricePerSqmMin.value);
    if (!rentOnly && pricePerSqmMax.value != null) params.pricePerSqmMax = String(pricePerSqmMax.value);
    if (nearbyKind.value) params.nearbyKind = nearbyKind.value;
    if (nearbyMaxM.value != null) params.nearbyMaxM = String(nearbyMaxM.value);
    if (floorMin.value != null) params.floorMin = String(floorMin.value);
    if (floorMax.value != null) params.floorMax = String(floorMax.value);
    if (totalFloorsMin.value != null) params.totalFloorsMin = String(totalFloorsMin.value);
    if (totalFloorsMax.value != null) params.totalFloorsMax = String(totalFloorsMax.value);
    if (yearMin.value != null) params.yearMin = String(yearMin.value);
    if (yearMax.value != null) params.yearMax = String(yearMax.value);
    if (maxAgeDays.value != null) params.maxAgeDays = String(maxAgeDays.value);
    // Geographic membership is database-owned. Send the complete station union,
    // radius and optional directional arc before count/dedupe/pagination/map.
    const selectedMetros = [...new Set(metro.value.map((name) => name.trim()).filter(Boolean))];
    if (selectedMetros.length) {
      params.metro = selectedMetros.join(",");
      if (metroMaxM.value != null) params.metroMaxM = String(metroMaxM.value);
      if (metroBearingFrom.value != null && metroBearingTo.value != null) {
        params.metroArc = `${metroBearingFrom.value},${metroBearingTo.value}`;
      }
    }
    if (!saleOnly && audience.value !== "any") params.audience = audience.value;
    if (!saleOnly && petFriendly.value) params.pets = "1";
    if (!saleOnly && roomOnlyFilter.value) params.roomOnly = "1";
    if (onlyWithPhotos.value) params.withPhotos = "1";
    if (trustedOnly.value) params.trustedOnly = "1";
    if (hideDanger.value) params.hideDanger = "1";
    if (owner.value) params.owner = owner.value;
    if (!saleOnly && childrenRequired.value) params.children = "1";
    if (newBuildingOnly.value) params.newBuilding = "1";
    if (dishwasherOnly.value) params.dishwasher = "1";
    if (airConditionerOnly.value) params.airConditioner = "1";
    if (parkingOnly.value) params.parking = "1";
    if (internetOnly.value) params.internet = "1";
    if (gasOnly.value) params.gas = "1";
    if (balconyOnly.value) params.balcony = "1";
    if (terraceOnly.value) params.terrace = "1";
    if (privateYardOnly.value) params.privateYard = "1";
    if (noElevatorOnly.value) params.noElevator = "1";
    if (noDepositOnly.value) params.noDeposit = "1";
    if (communalIncludedOnly.value) params.communalIncluded = "1";
    if (tvOnly.value) params.tv = "1";
    if (microwaveOnly.value) params.microwave = "1";
    if (ovenOnly.value) params.oven = "1";
    if (bidetOnly.value) params.bidet = "1";
    if (walkInClosetOnly.value) params.walkInCloset = "1";
    if (bathtubOnly.value) params.bathtub = "1";
    if (showerOnly.value) params.shower = "1";
    if (euroLayoutOnly.value) params.euroLayout = "1";
    if (noCommissionOnly.value) params.noCommission = "1";
    else {
      if (commissionPercentMin.value != null) params.commissionPercentMin = String(commissionPercentMin.value);
      if (commissionPercentMax.value != null) params.commissionPercentMax = String(commissionPercentMax.value);
    }
    params.sort = sort.value;
    if (query.value.trim()) params.query = query.value.trim();
    const defaultSources = [...new Set([...options.sources, ...SOCIAL_FLAT_SOURCES])];
    params.sources = source.value || defaultSources.join(",");
    if (customSites.value.length) params.customSites = customSites.value.join(",");
    if (!options.append) params.includeStats = "1";
    return params;
  }

  function resetValues(defaultCountry: string) {
    countries.value = [defaultCountry];
    city.value = "";
    region.value = "";
    district.value = "";
    clearMapZones();
    metro.value = [];
    propertyType.value = "any";
    dealType.value = "any";
    agency.value = "any";
    audience.value = "any";
    petFriendly.value = false;
    roomOnlyFilter.value = false;
    onlyWithPhotos.value = false;
    trustedOnly.value = false;
    hideDanger.value = false;
    owner.value = "";
    childrenRequired.value = false;
    newBuildingOnly.value = false;
    dishwasherOnly.value = false;
    airConditionerOnly.value = false;
    parkingOnly.value = false;
    internetOnly.value = false;
    gasOnly.value = false;
    balconyOnly.value = false;
    terraceOnly.value = false;
    privateYardOnly.value = false;
    noElevatorOnly.value = false;
    noDepositOnly.value = false;
    communalIncludedOnly.value = false;
    tvOnly.value = false;
    microwaveOnly.value = false;
    ovenOnly.value = false;
    bidetOnly.value = false;
    walkInClosetOnly.value = false;
    bathtubOnly.value = false;
    showerOnly.value = false;
    euroLayoutOnly.value = false;
    noCommissionOnly.value = false;
    commissionPercentMin.value = undefined;
    commissionPercentMax.value = undefined;
    sort.value = "newest";
    priceMin.value = undefined;
    priceMax.value = undefined;
    displayCurrency.value = "USD";
    roomsMin.value = undefined;
    roomsMax.value = undefined;
    bedroomsMin.value = undefined;
    bedroomsMax.value = undefined;
    areaMin.value = undefined;
    areaMax.value = undefined;
    pricePerSqmMin.value = undefined;
    pricePerSqmMax.value = undefined;
    metroMaxM.value = undefined;
    metroBearingFrom.value = undefined;
    metroBearingTo.value = undefined;
    nearbyKind.value = "";
    nearbyMaxM.value = undefined;
    radiusCenter.value = null;
    radiusM.value = DEFAULT_SEARCH_RADIUS_M;
    floorMin.value = undefined;
    floorMax.value = undefined;
    totalFloorsMin.value = undefined;
    totalFloorsMax.value = undefined;
    yearMin.value = undefined;
    yearMax.value = undefined;
    maxAgeDays.value = undefined;
    query.value = "";
    source.value = "";
    customSites.value = [];
  }

  return {
    countries, city, region, district, microdistrict, quartal, mapArea, propertyType, dealType, agency,
    petFriendly, roomOnlyFilter, onlyWithPhotos, trustedOnly, hideDanger, owner, childrenRequired, newBuildingOnly,
    dishwasherOnly, airConditionerOnly, parkingOnly, internetOnly, gasOnly, balconyOnly,
    terraceOnly, privateYardOnly, noElevatorOnly, noDepositOnly, communalIncludedOnly, noCommissionOnly,
    tvOnly, microwaveOnly, ovenOnly, bidetOnly, walkInClosetOnly, bathtubOnly, showerOnly, euroLayoutOnly,
    commissionPercentMin, commissionPercentMax, sort, audience, metro, priceMin, priceMax, roomsMin, roomsMax,
    bedroomsMin, bedroomsMax, areaMin, areaMax, pricePerSqmMin, pricePerSqmMax, metroMaxM,
    nearbyKind, nearbyMaxM, radiusCenter, radiusM, floorMin, floorMax, totalFloorsMin, totalFloorsMax, yearMin, yearMax,
    maxAgeDays, displayCurrency, query, source, customSites, showAdvanced, metroBearingFrom, metroBearingTo,
    buildFeedParams, resetValues,
  };
}
