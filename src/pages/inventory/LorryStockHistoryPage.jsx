import { ChevronRight, Search, Truck } from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { formatDateTime } from '@/utils/formatDate'
import { useCollectors } from '@/hooks/useCollections'
import { useVehicleUnloadings, useVehicles } from '@/hooks/useVehicle'
import { movementStatusLabel, vehicleLabel } from './vehicleMovementUtils'

function todayInputValue() {
  const today = new Date()
  const year = today.getFullYear()
  const month = String(today.getMonth() + 1).padStart(2, '0')
  const day = String(today.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export default function LorryStockHistoryPage() {
  const navigate = useNavigate()
  const { data: vehicles = [] } = useVehicles()
  const { data: collectors = [] } = useCollectors()
  const [vehicleId, setVehicleId] = useState('')
  const [fromDate, setFromDate] = useState(todayInputValue())
  const [toDate, setToDate] = useState(todayInputValue())

  // toDate's end-of-day — the backend filter is `< toDate`, so push the boundary to the start of
  // the NEXT day to make the picked day itself fully inclusive.
  const toDateExclusive = (() => {
    const d = new Date(`${toDate}T00:00:00Z`)
    d.setUTCDate(d.getUTCDate() + 1)
    return d.toISOString().slice(0, 10)
  })()

  const params = {
    ...(vehicleId ? { vehicleLocationId: vehicleId } : {}),
    fromDate: `${fromDate}T00:00:00Z`,
    toDate: `${toDateExclusive}T00:00:00Z`,
  }
  const { data: unloadings = [], isLoading } = useVehicleUnloadings(params)

  const vehicleById = Object.fromEntries(vehicles.map((v) => [v.id, v]))
  const collectorById = Object.fromEntries(collectors.map((c) => [c.id, c]))

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div>
        <p className="eyebrow">Inventory</p>
        <h1 style={{ color: 'var(--color-text-primary)', fontSize: 22, fontWeight: 800 }}>
          Lorry Stock History
        </h1>
        <p style={{ color: 'var(--color-text-muted)', fontSize: 13, marginTop: 4 }}>
          Find what happened to a vehicle's stock on a given day — pick a vehicle and date range,
          then open a result to see its full unloading detail, including any qty overrides.
        </p>
      </div>

      <section className="panel" style={{ padding: 16 }}>
        <div
          style={{
            display: 'grid',
            gap: 14,
            gridTemplateColumns: 'minmax(220px, 1fr) minmax(160px, 200px) minmax(160px, 200px)',
          }}
        >
          <label>
            <span className="form-label">Vehicle</span>
            <select
              className="form-input"
              value={vehicleId}
              onChange={(event) => setVehicleId(event.target.value)}
            >
              <option value="">All vehicles</option>
              {vehicles.map((vehicle) => (
                <option key={vehicle.id} value={vehicle.id}>
                  {vehicleLabel(vehicle)}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className="form-label">From Date</span>
            <input
              className="form-input"
              type="date"
              value={fromDate}
              onChange={(event) => setFromDate(event.target.value)}
            />
          </label>
          <label>
            <span className="form-label">To Date</span>
            <input
              className="form-input"
              type="date"
              value={toDate}
              onChange={(event) => setToDate(event.target.value)}
            />
          </label>
        </div>
      </section>

      <section className="panel" style={{ padding: 16 }}>
        <h2 style={{ color: 'var(--color-text-primary)', fontSize: 16, fontWeight: 800 }}>
          Results
        </h2>
        <div className="overflow-x-auto" style={{ marginTop: 12 }}>
          <table className="data-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Unloading No</th>
                <th>Vehicle</th>
                <th>Delivery Run</th>
                <th>Collector</th>
                <th>Status</th>
                <th className="text-right">Lines</th>
                <th className="text-right">Overrides</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr>
                  <td colSpan={9}>Loading...</td>
                </tr>
              ) : unloadings.length ? (
                unloadings.map((item) => {
                  const vehicle = vehicleById[item.vehicleLocationId]
                  const collector = item.collectorId ? collectorById[item.collectorId] : null
                  return (
                    <tr
                      key={item.id}
                      style={{ cursor: 'pointer' }}
                      onClick={() => navigate(`/inventory/vehicle-unloadings/${item.id}`)}
                    >
                      <td className="mono">{formatDateTime(item.unloadingDate)}</td>
                      <td className="mono">{item.unloadingNo}</td>
                      <td>
                        <Truck size={13} style={{ marginRight: 4, display: 'inline' }} />
                        {vehicle ? vehicleLabel(vehicle) : item.vehicleLocationId}
                      </td>
                      <td className="mono">{item.vehicleLoadingNo || item.deliveryRunId || '—'}</td>
                      <td>{collector?.name || (item.collectorId ? item.collectorId : 'Not assigned')}</td>
                      <td>{movementStatusLabel(item.status)}</td>
                      <td className="mono text-right">{item.lineCount}</td>
                      <td
                        className="mono text-right"
                        style={{
                          color: item.overrideCount > 0 ? 'var(--color-amber)' : 'var(--color-text-muted)',
                          fontWeight: item.overrideCount > 0 ? 800 : 400,
                        }}
                      >
                        {item.overrideCount || 0}
                      </td>
                      <td className="text-right">
                        <ChevronRight size={15} style={{ color: 'var(--color-text-muted)' }} />
                      </td>
                    </tr>
                  )
                })
              ) : (
                <tr>
                  <td colSpan={9}>
                    <Search size={13} style={{ marginRight: 6, display: 'inline' }} />
                    No unloadings found for this vehicle and date range.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  )
}
