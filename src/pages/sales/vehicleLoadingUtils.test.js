import { test } from 'node:test'
import assert from 'node:assert/strict'
import { filterActiveLoadingsForRun, toInputDate } from './vehicleLoadingUtils.js'

const RUN = 'run-1'
const DATE = '2026-12-05'
const loading = (overrides) => ({
  id: 'l',
  deliveryRunId: RUN,
  vehicleLocationId: 'veh-A',
  loadingDate: '2026-12-05T00:00:00Z',
  unloadedOn: null,
  ...overrides,
})
const vehicles = (rows) => [...new Set(rows.map((r) => r.vehicleLocationId))]

test('unloaded loading + active loading on the same run/date resolves to the active one', () => {
  const rows = [
    loading({ id: '00003', vehicleLocationId: 'JCQ4', unloadedOn: '2026-12-05T10:00:00Z' }),
    loading({ id: '00004', vehicleLocationId: 'J8DW', unloadedOn: '2026-12-05T11:00:00Z' }),
    loading({ id: '00006', vehicleLocationId: 'JCQ4' }),
  ]
  const active = filterActiveLoadingsForRun(rows, RUN, DATE)
  assert.deepEqual(
    active.map((r) => r.id),
    ['00006']
  )
  assert.deepEqual(vehicles(active), ['JCQ4'])
})

test('only unloaded loadings leaves no active vehicle', () => {
  const rows = [
    loading({ unloadedOn: '2026-12-05T10:00:00Z' }),
    loading({ vehicleLocationId: 'veh-B', unloadedOn: '2026-12-05T11:00:00Z' }),
  ]
  assert.deepEqual(filterActiveLoadingsForRun(rows, RUN, DATE), [])
})

test('two active loadings on different vehicles stay ambiguous', () => {
  const rows = [loading({ id: 'a' }), loading({ id: 'b', vehicleLocationId: 'veh-B' })]
  assert.equal(vehicles(filterActiveLoadingsForRun(rows, RUN, DATE)).length, 2)
})

test('two active loadings on the same vehicle resolve to one vehicle', () => {
  const rows = [loading({ id: 'a' }), loading({ id: 'b' })]
  assert.deepEqual(vehicles(filterActiveLoadingsForRun(rows, RUN, DATE)), ['veh-A'])
})

test('other delivery run or other Colombo date is excluded', () => {
  const rows = [
    loading({ id: 'other-run', deliveryRunId: 'run-2' }),
    loading({ id: 'other-day', loadingDate: '2026-12-06T00:00:00Z' }),
    loading({ id: 'match' }),
  ]
  assert.deepEqual(
    filterActiveLoadingsForRun(rows, RUN, DATE).map((r) => r.id),
    ['match']
  )
})

test('2026-12-04T20:00Z is Colombo 2026-12-05 01:30 and matches 2026-12-05 only', () => {
  const rows = [loading({ id: 'late-utc', loadingDate: '2026-12-04T20:00:00Z' })]
  assert.equal(toInputDate('2026-12-04T20:00:00Z'), '2026-12-05')
  assert.equal(filterActiveLoadingsForRun(rows, RUN, '2026-12-05').length, 1)
  assert.equal(filterActiveLoadingsForRun(rows, RUN, '2026-12-04').length, 0)
})

test('handles null/undefined list', () => {
  assert.deepEqual(filterActiveLoadingsForRun(null, RUN, DATE), [])
  assert.deepEqual(filterActiveLoadingsForRun(undefined, RUN, DATE), [])
})
