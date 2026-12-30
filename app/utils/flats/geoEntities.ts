import type { FlatGeoZone, FlatGeoZonesResponse } from "~~/shared/contracts/flatGeo";

export interface FlatGeoEntity {
  id: string;
  parentId: string | null;
  type: string;
  canonicalName: string;
  label: string;
  center: { lat: number; lng: number };
  accuracyM: number;
  boundary?: FlatGeoZone["boundary"];
  color?: string;
  mode?: string;
  routeRefs?: string[];
  lineColor?: string;
  lineColors?: string[];
}

/** Every zone of a city as one flat list, for the map overlays that select by `type`. */
export function flatGeoEntities(response: Partial<FlatGeoZonesResponse> | null | undefined): FlatGeoEntity[] {
  const groups = Object.entries(response || {})
    .filter(([key, value]) => key !== "cityZone" && Array.isArray(value))
    .map(([, value]) => value as FlatGeoZone[]);

  const entities: FlatGeoEntity[] = [];
  for (const zone of groups.flat()) {
    if (!zone?.id || !zone.name || !Number.isFinite(zone.lat) || !Number.isFinite(zone.lng)) continue;
    entities.push({
      id: zone.id,
      parentId: zone.parentId ?? null,
      type: zone.type || "",
      canonicalName: zone.name,
      label: zone.label || zone.name,
      center: { lat: zone.lat, lng: zone.lng },
      accuracyM: Number.isFinite(zone.radiusM) ? Number(zone.radiusM) : 0,
      boundary: zone.boundary,
      color: zone.color,
      mode: zone.mode,
      routeRefs: zone.routeRefs,
      lineColor: zone.lineColor,
      lineColors: zone.lineColors,
    });
  }
  return entities;
}
