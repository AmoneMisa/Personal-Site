import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../app/components/flats/FlatMap.client.vue', import.meta.url), 'utf8');
const page = await readFile(new URL('../app/pages/flat-finder/[...slug].vue', import.meta.url), 'utf8');

test('map remains mounted when the active filters return no listings', () => {
  assert.match(page, /<section class="flats__map-wrap"><client-only><flat-map/u);
  assert.doesNotMatch(page, /<section v-if="listings\.length" class="flats__map-wrap"/u);
  assert.match(source, /watch\(\(\) => stableQueryKey\(normalizedRouteQuery\(\)\), \(\) => \{\s+preserveCamera = true;\s+void loadFullMapFeed\(\);\s+\}\)/u);
});

test('metro uses one selected proximity shape instead of three overlapping discovery rings', () => {
  assert.doesNotMatch(source, /renderMetroPresetRings/u);
  assert.match(source, /if \(anyChosen\) renderMetroSelection\(chosen\)/u);
  assert.match(source, /sectorPolygon\(station, shapeRadiusM\.value/u);
  assert.match(source, /outline\.on\("click", \(event: any\) => handleLayerClick\(event, \(\) => metroToggle\(station\)\)\)/u);
});

test('draw mode consumes clicks on interactive map overlays before their normal action', () => {
  assert.ok(source.includes('function handleLayerClick(event: any, action: () => void)'));
  assert.ok(source.includes('if (addDrawPoint(event)) return;'));
  assert.ok(source.includes('marker.on("click", (event: any) => handleLayerClick(event, () => openCluster(drawn.cluster)));'));
  assert.ok(source.includes('const onClick = (event: any) => handleLayerClick(event'));
  assert.ok(source.includes('shape.on("click", (event: any) => handleLayerClick(event, () => focusZone(zone)));'));
});
