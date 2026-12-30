import assert from 'node:assert/strict'
import test from 'node:test'
import * as Vue from 'vue'
import { withVueSetup } from './helpers/vueSetup.mjs'
import { buildAutoResultTree } from '~/utils/mergeJson/autoResult.ts'
import { makeDiffSet } from '~/utils/mergeJson/diff.ts'
import { flatLineKey, parseFlatTextToTree, toFlatText } from '~/utils/mergeJson/flat.ts'
import { fixJsonText } from '~/utils/mergeJson/jsonFix.ts'
import {
  collectLeafPaths, findInexactNumbers, getByPath, joinPath, keyExistsOrConflicts, normalizeLoadedJson,
  pickLeaves, removeByPath, renameByPath, setByPath, sortJsonDeep, splitPath,
} from '~/utils/mergeJson/json.ts'

const merge = (a, b, truth = 'A') => buildAutoResultTree(a, b, truth)

test('merging keeps every value of both files', () => {
  assert.deepEqual(merge({ l: [1, 2] }, { l: [1, 2, 3] }), { l: [1, 2, 3] })
  assert.deepEqual(merge({ a: 'text' }, { a: { b: 1 } }), { a: 'text' })
  assert.deepEqual(merge({ a: null }, { a: { b: 1 } }), { a: null })
  assert.deepEqual(merge({ x: 1 }, { e: {}, l: [], _meta: { v: 1 } }), { x: 1, e: {}, l: [], _meta: { v: 1 } })
  assert.deepEqual(merge({ x: {} }, { x: { 'v1.0': 'q', '': 'empty' } }), { x: { 'v1.0': 'q', '': 'empty' } })
  assert.deepEqual(merge({ x: 1 }, JSON.parse('{"constructor":"c","toString":"t"}')), { x: 1, constructor: 'c', toString: 't' })
  assert.deepEqual(merge({ a: { x: 1 } }, { a: { x: 2, y: 3 } }, 'B'), { a: { x: 2, y: 3 } })
  // Only one file is loaded so far.
  assert.deepEqual(merge({}, [1, 2]), [1, 2])
})

test('records are matched by id instead of being mixed by position', () => {
  const a = [{ id: 1, name: 'one' }, { id: 2, name: 'two' }]
  const b = [{ id: 2, age: 5 }, { id: 3, age: 7 }]
  assert.deepEqual(merge(a, b), [{ id: 1, name: 'one' }, { id: 2, name: 'two', age: 5 }, { id: 3, age: 7 }])
  assert.deepEqual(a[1], { id: 2, name: 'two' }, 'the loaded file is not changed')
})

test('any key survives the way to a path and back', () => {
  const keys = ['a.b', 'a=b', '', ' lead', 'trail ', 'slash\\', 'slash\\ ', 'line\nbreak', '"quoted"', 'Ключ', '_', '\\_', '__proto__', '0']
  for (const key of keys) assert.deepEqual(splitPath(joinPath(['x', key, 'y'])), ['x', key, 'y'], JSON.stringify(key))

  const source = JSON.parse(JSON.stringify({ list: [1, { b: [] }], empty: {}, text: '“Привет” = \\ \n', nested: {} }))
  for (const key of keys) Object.defineProperty(source.nested, key, { value: key, enumerable: true, writable: true, configurable: true })
  const parsed = parseFlatTextToTree(toFlatText(source, 'asc'), source)
  assert.equal(parsed.ok, true)
  assert.equal(JSON.stringify(parsed.value), JSON.stringify(source), 'flat view changes neither data nor key order')
})

test('flat text: lists, conflicts and half-typed values', () => {
  assert.deepEqual(parseFlatTextToTree('l.1 = 2\nl.0 = 1').value, { l: [1, 2] })
  assert.deepEqual(parseFlatTextToTree('l.0 = 1\nl.2 = 3', { l: [1, 2, 3] }).value, { l: [1, 3] }, 'a deleted line leaves no hole')
  assert.deepEqual(parseFlatTextToTree('o.0 = 1', { o: { 0: 'x' } }).value, { o: { 0: 1 } })
  assert.equal(parseFlatTextToTree('a = 1\na.b = 2').ok, false)
  assert.equal(parseFlatTextToTree('a.b = 2\na = 1').ok, false)
  assert.equal(parseFlatTextToTree('no separator').ok, false)
  assert.deepEqual(parseFlatTextToTree('a = plain text').value, { a: 'plain text' })
  assert.equal(flatLineKey('page.title = "a = b"'), 'page.title')
  assert.deepEqual(toFlatText({ l: Array.from({ length: 11 }, (_, i) => i) }, 'asc').split('\n').slice(0, 3), ['l.0 = 0', 'l.1 = 1', 'l.2 = 2'])
})

test('data cannot reach the prototype of other objects', () => {
  const parsed = parseFlatTextToTree('__proto__.polluted = 1\nconstructor.prototype.polluted = 1')
  assert.equal(parsed.ok, true)
  setByPath({}, '__proto__.polluted', 1)
  sortJsonDeep(JSON.parse('{"__proto__":{"polluted":1}}'), 'asc')
  assert.equal({}.polluted, undefined)
})

test('fixing repairs quotes around strings and leaves text alone', () => {
  assert.deepEqual(fixJsonText('{"a":"“Привет”, it’s"}').value, { a: '“Привет”, it’s' })
  assert.deepEqual(fixJsonText('{“a”: ‘x’, \'b\': \'it\'s "ok"\',\u00A0"c": "«“y”»"}').value, { a: 'x', b: 'it\'s "ok"', c: '«“y”»' })
  assert.equal(fixJsonText('{"a": }').ok, false)
})

test('only real translation files are unfolded on load', () => {
  assert.deepEqual(normalizeLoadedJson({ 'common.save': 'S', 'common.exit': 'E', title: 'T' }), { common: { save: 'S', exit: 'E' }, title: 'T' })
  assert.deepEqual(normalizeLoadedJson({ 'common.save': 'S' }, { common: { exit: 'E' } }), { common: { save: 'S' } })
  for (const untouched of [
    { 'Save. Exit': 'x', 'Save. Stay': 'y' }, { 'example.com': 1, 'test.org': 2 },
    { a: 'x', 'a.b': 'y', 'a.c': 'z' }, { 'a.b': 1, 'a.c': 2, config: { x: 1 } },
  ]) assert.deepEqual(normalizeLoadedJson(untouched), untouched)
})

test('rounded numbers are reported', () => {
  assert.deepEqual(findInexactNumbers('{"id":12345678901234567890,"t":"12345678901234567890","ok":1234567890123456}'), ['12345678901234567890'])
})

test('rename and delete keep order, lists and existing keys', () => {
  const doc = { a: 1, b: { c: 2 }, d: [1, 2, 3] }
  assert.equal(renameByPath(doc, 'b', 'z').ok, true)
  assert.deepEqual(Object.keys(doc), ['a', 'z', 'd'])
  assert.deepEqual(renameByPath(doc, 'z', 'a'), { ok: false, reason: 'exists' })
  assert.equal(renameByPath(doc, 'z.c', 'a.c').ok, false)
  assert.deepEqual(doc, { a: 1, z: { c: 2 }, d: [1, 2, 3] })
  assert.equal(renameByPath(doc, 'z', 'z.inner').ok, true)
  assert.deepEqual(doc.z, { inner: { c: 2 } })
  removeByPath(doc, 'd.1')
  assert.equal(JSON.stringify(doc.d), '[1,3]')
  assert.equal(keyExistsOrConflicts(doc, 'd.2').ok, true)
  assert.equal(keyExistsOrConflicts(doc, 'd.9').ok, false)
})

test('differences include type changes and empty blocks', () => {
  const a = { n: 1, s: '', e: {}, l: [1, 2], same: { x: [] } }
  const b = { n: '1', s: null, l: [1, 3], same: { x: [] } }
  const diff = makeDiffSet(a, b)
  assert.deepEqual([...diff].sort(), ['e', 'l.1', 'n', 's'])
  assert.deepEqual(pickLeaves(a, diff), { n: 1, s: '', e: {}, l: [1, 2] })
  assert.deepEqual(collectLeafPaths({ a: { b: [{}] } }), ['a.b.0'])
  assert.equal(getByPath({ a: 'text' }, 'a.length'), undefined)
})

async function mergeUi(t, a, b) {
  const { useMergeJsonState } = await import('~/composables/mergeJson/useMergeJsonState.ts')
  const { value } = withVueSetup(t, () => useMergeJsonState({ inexactNumbers: list => `rounded ${list}` }))
  const ui = Vue.proxyRefs(value)
  await ui.onFilesA([new File([JSON.stringify(a)], 'a.json')])
  await ui.onFilesB([new File([JSON.stringify(b)], 'b.json')])
  await Vue.nextTick()
  return ui
}

test('typing in the flat view neither rewrites the text nor leaks half-typed keys', async t => {
  globalThis.window ??= globalThis
  globalThis.document ??= { addEventListener() {}, removeEventListener() {} }
  globalThis.addEventListener ??= () => {}
  globalThis.removeEventListener ??= () => {}
  const ui = await mergeUi(t, { same: 1, list: [1, 2], a: 'x' }, { same: 1, list: [1, 2], a: 'y' })
  ui.viewMode = 'flat'
  ui.onlyDiff = true
  assert.equal(ui.resultTextFlat, 'a = "x"')
  for (const typed of ['a = "x"\nn', 'a = "x"\nne = "', 'a = "x"\nnew = "v"']) {
    ui.onResultFlatChange(typed)
    assert.equal(ui.resultTextFlat, typed)
  }
  assert.deepEqual(JSON.parse(ui.resultTextJson), { same: 1, list: [1, 2], a: 'x', new: 'v' })

  ui.onResultFlatChange('broken')
  assert.equal(ui.canDownload, false)
  ui.onlyDiff = false
  assert.equal(ui.canDownload, true)
  assert.equal(ui.errorR, null)
})

test('picks, marks and warnings follow the data', async t => {
  const ui = await mergeUi(t, { a: 'x', b: 1 }, { a: 'y', b: 1, c: 2 })
  ui.selectKey('a')
  ui.useB()
  assert.equal(JSON.parse(ui.resultTextJson).a, 'y')
  assert.ok(ui.decorationsR.some(mark => mark.path === 'a' && mark.kind === 'conflict'))
  ui.onResultJsonChange('{"a":"x","b":5,"c":2}')
  assert.deepEqual(ui.decorationsR.filter(mark => mark.kind === 'edited').map(mark => mark.path), ['b'])
  ui.onResultJsonChange('{"a":"x","b":1,"c":2}')
  assert.equal(ui.decorationsR.some(mark => mark.kind === 'edited'), false, 'an undone edit is not marked')

  await ui.onFilesB([new File(['{"id":12345678901234567890}'], 'b.json')])
  assert.equal(ui.errorB, 'rounded 12345678901234567890')
  await Vue.nextTick()
  assert.deepEqual(Object.keys(ui.pickByKey), [])
})
