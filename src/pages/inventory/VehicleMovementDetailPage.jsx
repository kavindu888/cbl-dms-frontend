import {
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  PackageX,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  Wrench,
  X,
  XCircle,
} from 'lucide-react'
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { toast } from 'sonner'
import EmptyState from '@components/ui/EmptyState'
import Modal from '@components/ui/Modal'
import StatusBadge from '@components/ui/StatusBadge'
import {
  useAdminAddAppliedLoadingLine,
  useAdminRemoveAppliedLoadingLine,
  useAdminRemoveAppliedUnloadingLine,
  useAdminUpdateAppliedLoadingLineQty,
  useAdminUpdateAppliedUnloadingLineQty,
  useAutoFixVehicleUnloadingDraft,
  useAutoRepairVehicleLoadingLines,
  useRemoveVehicleLoadingLine,
  useRemoveVehicleUnloadingLine,
  useRestoreVehicleLoadingStock,
  useVehicles,
} from '@/hooks/useVehicle'
import { useCollectors } from '@/hooks/useCollections'
import { inventoryService } from '@/services/api/inventoryService'
import { masterService } from '@/services/api/masterService'
import { salesService } from '@/services/api/salesService'
import { usersService } from '@/services/api/usersService'
import { useAuthStore } from '@stores/authStore'
import { PERMISSIONS, userHasPermission } from '@/utils/permissions'
import { formatDateTime } from '@/utils/formatDate'
import { formatLKR } from '@/utils/formatCurrency'
import {
  calculateVehicleSellingPrice,
  calculateVehicleSellingValue,
  calculateVehicleUnitCostValue,
  formatNumber,
  getQtyAvailable,
  getMrp,
  getUnitCost,
  movementStatusLabel,
  vehicleLabel,
} from './vehicleMovementUtils'

const OTHER_MOVEMENT_TYPE_LABELS = {
  GrnReceipt: 'GRN Receipt',
  SalesIssue: 'Sales Issue',
  SalesReturn: 'Sales Return',
  PurchaseReturn: 'Purchase Return',
  AdjustmentIn: 'Stock Adjustment (in)',
  AdjustmentOut: 'Stock Adjustment (out)',
  TransferOut: 'Transfer Out',
  TransferIn: 'Transfer In',
  StocktakeAdjust: 'Stocktake Adjustment',
  VehicleLoad: 'Vehicle Load',
  VehicleUnload: 'Vehicle Unload',
}
function movementTypeLabel(value) {
  return OTHER_MOVEMENT_TYPE_LABELS[value] || value
}

function AdminAddLoadingLineModal({ open, onOpenChange, onAdd, isSubmitting }) {
  const [products, setProducts] = useState([])
  const [isLoadingProducts, setIsLoadingProducts] = useState(false)
  const [productSearch, setProductSearch] = useState('')
  const [selectedProduct, setSelectedProduct] = useState(null)
  const [batches, setBatches] = useState([])
  const [isLoadingBatches, setIsLoadingBatches] = useState(false)
  const [selectedBatch, setSelectedBatch] = useState(null)
  const [qty, setQty] = useState('')

  useEffect(() => {
    if (!open) return
    setProductSearch('')
    setSelectedProduct(null)
    setBatches([])
    setSelectedBatch(null)
    setQty('')
  }, [open])

  useEffect(() => {
    if (!open) return undefined
    let active = true
    setIsLoadingProducts(true)
    masterService
      .listAllProducts({ pageSize: 100, status: 'Active' })
      .then((items) => {
        if (active) setProducts(items || [])
      })
      .catch(() => {
        if (active) setProducts([])
      })
      .finally(() => {
        if (active) setIsLoadingProducts(false)
      })
    return () => {
      active = false
    }
  }, [open])

  useEffect(() => {
    if (!selectedProduct) {
      setBatches([])
      setSelectedBatch(null)
      return undefined
    }
    let active = true
    setIsLoadingBatches(true)
    inventoryService
      .listStockBatches(selectedProduct.id, {})
      .then((rows) => {
        if (active) setBatches((rows || []).filter((batch) => getQtyAvailable(batch) > 0))
      })
      .catch(() => {
        if (active) setBatches([])
      })
      .finally(() => {
        if (active) setIsLoadingBatches(false)
      })
    return () => {
      active = false
    }
  }, [selectedProduct])

  const filteredProducts = useMemo(() => {
    const term = productSearch.trim().toLowerCase()
    if (!term) return products.slice(0, 30)
    return products
      .filter((product) =>
        `${product.name} ${product.sku} ${product.barcode || ''}`.toLowerCase().includes(term)
      )
      .slice(0, 30)
  }, [productSearch, products])

  // Same treatment as the New Loading page's own batch picker: repeated GRNs/returns fragment the
  // same product/MRP into many near-identical batch rows — group by MRP for picking (one row per
  // price, qty summed), and draw across the group's real underlying batches (soonest-expiry first)
  // when submitting, so each resulting applied line still references one real batch.
  const groupedBatches = useMemo(() => {
    const groups = new Map()
    for (const batch of batches) {
      const key = Number(getMrp(batch)).toFixed(2)
      if (!groups.has(key)) groups.set(key, { mrp: getMrp(batch), batches: [] })
      groups.get(key).batches.push(batch)
    }
    return Array.from(groups.values())
      .map((group) => {
        const available = group.batches.reduce((sum, b) => sum + getQtyAvailable(b), 0)
        const costs = new Set(group.batches.map((b) => getUnitCost(b)))
        return {
          id: `mrp-${group.mrp}`,
          batchNo: group.batches.length > 1 ? `${group.batches.length} batches` : group.batches[0].batchNo,
          qtyAvailable: available,
          unitCostSmallest: costs.size === 1 ? [...costs][0] : null,
          unitCostVaries: costs.size > 1,
          mrp: group.mrp,
          batches: group.batches,
        }
      })
      .sort((a, b) => Number(a.mrp) - Number(b.mrp))
  }, [batches])

  async function handleSubmit() {
    const requestedQty = Number(qty)
    if (!selectedProduct || !selectedBatch) {
      toast.error('Select a product and a main-stock batch first.')
      return
    }
    if (!requestedQty || requestedQty <= 0) {
      toast.error('Enter a quantity greater than zero.')
      return
    }
    if (requestedQty > getQtyAvailable(selectedBatch)) {
      toast.error('Quantity cannot exceed the available batch quantity.')
      return
    }

    const sortedBatches = [...selectedBatch.batches].sort((a, b) => {
      if (!a.expiryDate) return 1
      if (!b.expiryDate) return -1
      return new Date(a.expiryDate) - new Date(b.expiryDate)
    })

    let remaining = requestedQty
    let addedCount = 0
    let anyFailed = false
    for (const batch of sortedBatches) {
      if (remaining <= 0) break
      const drawQty = Math.min(remaining, getQtyAvailable(batch))
      if (drawQty <= 0) continue

      try {
        await onAdd({
          productId: selectedProduct.id,
          productSku: selectedProduct.sku,
          sourceBatchId: batch.id,
          qtySmallest: drawQty,
        })
        addedCount++
        remaining -= drawQty
      } catch {
        anyFailed = true
        // The mutation hook already surfaced the error via toast — keep drawing from the
        // remaining batches instead of abandoning the whole request.
      }
    }

    if (addedCount && !anyFailed && remaining <= 0) {
      // Each successful draw already shows its own "Line added" toast (see
      // useAdminAddAppliedLoadingLine) — only the multi-batch case needs an extra summary.
      if (addedCount > 1) toast.message(`Drew across ${addedCount} batches to cover the quantity.`)
      onOpenChange(false)
    } else if (addedCount) {
      toast.warning(
        remaining > 0
          ? `Only ${formatNumber(requestedQty - remaining)} of ${formatNumber(requestedQty)} could be added — try the rest again.`
          : `Added ${addedCount} line(s), but one or more batches failed.`
      )
    }
  }

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="Add Line to Applied Loading"
      description="Pick a product and a main-stock batch. Stock moves to the vehicle immediately."
      maxWidth="620px"
      contentStyle={{ borderRadius: 12, overflow: 'hidden', padding: 24 }}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <label>
          <span className="form-label">Product</span>
          <input
            className="form-input"
            value={productSearch}
            onChange={(event) => {
              setProductSearch(event.target.value)
              setSelectedProduct(null)
            }}
            placeholder="Search SKU, barcode, or product name"
          />
        </label>
        {!selectedProduct && productSearch.trim() ? (
          <div
            style={{
              border: '1px solid var(--color-border)',
              borderRadius: 8,
              maxHeight: 200,
              overflowY: 'auto',
            }}
          >
            {isLoadingProducts ? (
              <div style={{ color: 'var(--color-text-muted)', padding: 12 }}>Loading products...</div>
            ) : filteredProducts.length ? (
              filteredProducts.map((product) => (
                <button
                  key={product.id}
                  type="button"
                  onClick={() => setSelectedProduct(product)}
                  style={{
                    borderBottom: '1px solid var(--color-border)',
                    display: 'block',
                    padding: '9px 12px',
                    textAlign: 'left',
                    width: '100%',
                  }}
                >
                  <strong style={{ color: 'var(--color-text-primary)', display: 'block' }}>
                    {product.name}
                  </strong>
                  <span className="mono" style={{ color: 'var(--color-teal)', fontSize: 11 }}>
                    {product.sku}
                  </span>
                </button>
              ))
            ) : (
              <div style={{ color: 'var(--color-text-muted)', padding: 12 }}>No products found.</div>
            )}
          </div>
        ) : null}
        {selectedProduct ? (
          <>
            <div
              style={{
                alignItems: 'center',
                background: 'var(--color-bg-hover)',
                border: '1px solid var(--color-border)',
                borderRadius: 8,
                display: 'flex',
                gap: 10,
                padding: '9px 12px',
              }}
            >
              <span className="product-sku-badge mono">{selectedProduct.sku}</span>
              <strong style={{ color: 'var(--color-text-primary)', flex: 1 }}>{selectedProduct.name}</strong>
              <button
                type="button"
                className="button-secondary"
                onClick={() => {
                  setSelectedProduct(null)
                  setProductSearch('')
                }}
                style={{ height: 28 }}
              >
                Change
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Batch No</th>
                    <th className="text-right">Available Qty</th>
                    <th className="text-right">Unit Cost</th>
                    <th className="text-right">MRP</th>
                    <th className="text-right">Select</th>
                  </tr>
                </thead>
                <tbody>
                  {isLoadingBatches ? (
                    <tr>
                      <td colSpan={5}>Loading batches...</td>
                    </tr>
                  ) : groupedBatches.length ? (
                    groupedBatches.map((batch) => (
                      <tr
                        key={batch.id}
                        style={{
                          boxShadow:
                            selectedBatch?.id === batch.id ? 'inset 3px 0 var(--color-teal)' : 'none',
                        }}
                      >
                        <td className="mono">{batch.batchNo || '—'}</td>
                        <td className="mono text-right">{formatNumber(getQtyAvailable(batch))}</td>
                        <td className="mono text-right">
                          {batch.unitCostVaries ? 'Varies' : formatLKR(getUnitCost(batch))}
                        </td>
                        <td className="mono text-right">{formatLKR(getMrp(batch))}</td>
                        <td className="text-right">
                          <button
                            type="button"
                            className={selectedBatch?.id === batch.id ? 'button-primary' : 'button-secondary'}
                            onClick={() => setSelectedBatch(batch)}
                            style={{ height: 28 }}
                          >
                            Select
                          </button>
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={5}>No available main-stock batches for this product.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </>
        ) : null}
        {selectedBatch ? (
          <label>
            <span className="form-label">Quantity *</span>
            <input
              className="form-input mono"
              type="number"
              min="0.0001"
              step="0.0001"
              max={getQtyAvailable(selectedBatch)}
              value={qty}
              onChange={(event) => setQty(event.target.value)}
            />
            <small className="mono" style={{ color: 'var(--color-text-muted)' }}>
              Max available: {formatNumber(getQtyAvailable(selectedBatch))}
            </small>
          </label>
        ) : null}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
          <button
            type="button"
            className="button-secondary"
            disabled={isSubmitting}
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </button>
          <button
            type="button"
            className="button-primary"
            disabled={isSubmitting || !selectedBatch || !qty}
            onClick={handleSubmit}
          >
            {isSubmitting ? 'Adding...' : 'Add Line'}
          </button>
        </div>
      </div>
    </Modal>
  )
}

function InfoTile({ label, value, mono = false }) {
  return (
    <div
      style={{
        background: 'var(--color-bg-base)',
        border: '1px solid var(--color-border)',
        borderRadius: 8,
        minHeight: 72,
        padding: 12,
      }}
    >
      <div className="form-label" style={{ fontSize: 10 }}>
        {label}
      </div>
      <div
        className={mono ? 'mono' : undefined}
        style={{
          color: 'var(--color-text-primary)',
          fontSize: 13,
          fontWeight: 650,
          marginTop: 7,
          overflowWrap: 'anywhere',
        }}
      >
        {value || '—'}
      </div>
    </div>
  )
}

function formatUserId(value) {
  if (!value) return '—'
  return value.length > 16 ? `${value.slice(0, 8)}...${value.slice(-6)}` : value
}

export default function VehicleMovementDetailPage({
  kind,
  basePath,
  useDetail,
  useApply,
  useCancel,
}) {
  const { id } = useParams()
  const navigate = useNavigate()
  const { data: movement, isLoading } = useDetail(id)
  const { data: vehicles = [] } = useVehicles()
  const applyMovement = useApply()
  const cancelMovement = useCancel()
  const { user } = useAuthStore()
  const canManageVehicles = userHasPermission(user, PERMISSIONS.inventory.vehicleManage)
  const removeAppliedUnloadingLine = useAdminRemoveAppliedUnloadingLine(id)
  const updateAppliedUnloadingLineQty = useAdminUpdateAppliedUnloadingLineQty(id)
  const removeAppliedLoadingLine = useAdminRemoveAppliedLoadingLine(id)
  const updateAppliedLoadingLineQty = useAdminUpdateAppliedLoadingLineQty(id)
  const addAppliedLoadingLine = useAdminAddAppliedLoadingLine(id)
  const autoRepairLoadingLines = useAutoRepairVehicleLoadingLines(id)
  const restoreLoadingStock = useRestoreVehicleLoadingStock(id)
  const removeDraftUnloadingLine = useRemoveVehicleUnloadingLine(id)
  const removeDraftLoadingLine = useRemoveVehicleLoadingLine(id)
  const autoFixUnloadingDraft = useAutoFixVehicleUnloadingDraft(id)
  const { data: collectors = [] } = useCollectors()
  const [deliveryRuns, setDeliveryRuns] = useState([])
  const [productById, setProductById] = useState({})
  const [categoryDiscountByCategoryId, setCategoryDiscountByCategoryId] = useState({})
  const fetchedCategoryDiscountIdsRef = useRef(new Set())
  const [isLoadingProducts, setIsLoadingProducts] = useState(false)
  const [createdByName, setCreatedByName] = useState('')
  const [isApplyModalOpen, setIsApplyModalOpen] = useState(false)
  const [isCancelModalOpen, setIsCancelModalOpen] = useState(false)
  const [cancelReason, setCancelReason] = useState('')
  const [lineSearch, setLineSearch] = useState('')
  const [editingLineId, setEditingLineId] = useState(null)
  const [editingQty, setEditingQty] = useState('')
  const [isAddLineModalOpen, setIsAddLineModalOpen] = useState(false)
  const [expandedLineGroups, setExpandedLineGroups] = useState(new Set())
  const [reservationsByProductId, setReservationsByProductId] = useState({})
  const [reservationsLoaded, setReservationsLoaded] = useState(false)
  const [salesReportByProductId, setSalesReportByProductId] = useState({})
  const [salesReportLoaded, setSalesReportLoaded] = useState(false)
  const [auditProductId, setAuditProductId] = useState(null)
  const vehicle = vehicles.find((item) => item.id === movement?.vehicleLocationId)
  const status = movementStatusLabel(movement?.status)
  const isUnloading = kind === 'Unloading'
  const showAdminLineControls = status === 'Applied' && canManageVehicles
  // Draft lines haven't moved any stock yet, so removing one is low-risk (unlike an Applied line,
  // which needs its stock movement reversed) — this unblocks the common case where a draft sat
  // around long enough that one product's expected vehicle stock no longer matches reality (sold
  // off, corrected elsewhere, etc.), without forcing the whole movement to be discarded.
  const showDraftLineControls = status === 'Draft' && canManageVehicles
  const removeDraftLine = isUnloading ? removeDraftUnloadingLine : removeDraftLoadingLine
  const removeAppliedLine = isUnloading ? removeAppliedUnloadingLine : removeAppliedLoadingLine
  const updateAppliedLineQty = isUnloading ? updateAppliedUnloadingLineQty : updateAppliedLoadingLineQty
  const adminLineActionPending =
    removeAppliedLine.isPending || updateAppliedLineQty.isPending || addAppliedLoadingLine.isPending ||
    removeDraftLine.isPending

  async function deleteDraftLine(lineId) {
    if (!window.confirm('Remove this line from the draft? No stock has moved yet, so this is safe — you can re-add it later if needed.'))
      return
    try {
      await removeDraftLine.mutateAsync(lineId)
    } catch {
      /* The mutation hook displays the API error. */
    }
  }

  function startEditingLine(line) {
    setEditingLineId(line.id)
    setEditingQty(String(line.qtySmallest))
  }

  function cancelEditingLine() {
    setEditingLineId(null)
    setEditingQty('')
  }

  async function saveEditingLine(lineId) {
    const qty = Number(editingQty)
    if (!Number.isFinite(qty) || qty <= 0) {
      toast.error('Enter a quantity greater than zero.')
      return
    }
    try {
      await updateAppliedLineQty.mutateAsync({ lineId, qtySmallest: qty })
      cancelEditingLine()
    } catch {
      /* The mutation hook displays the API error. */
    }
  }

  async function deleteAppliedLine(lineId) {
    if (!window.confirm('Remove this line and reverse its stock movement? This cannot be undone.'))
      return
    try {
      await removeAppliedLine.mutateAsync(lineId)
    } catch {
      /* The mutation hook displays the API error. */
    }
  }

  async function addAppliedLine(payload) {
    // Closing the modal is now the modal's own call — a grouped MRP selection draws across
    // several real batches in one submission (see AdminAddLoadingLineModal), so this can be
    // called more than once per submit and must not close the modal after just the first.
    await addAppliedLoadingLine.mutateAsync(payload)
  }
  const deliveryRunById = useMemo(
    () => Object.fromEntries(deliveryRuns.map((run) => [run.id, run])),
    [deliveryRuns]
  )
  function resolveLineCategoryDiscount(line) {
    const categoryId = productById[line.productId]?.categoryId
    return categoryId ? categoryDiscountByCategoryId[categoryId] || 0 : 0
  }
  const filteredLines = useMemo(() => {
    const lines = movement?.lines || []
    const query = lineSearch.trim().toLowerCase()
    if (!query) return lines

    return lines.filter((line) => {
      const product = productById[line.productId]
      const qty = Number(line.qtySmallest || 0)
      const unitCost = Number(line.unitCostSmallest || 0)
      const categoryDiscountPercent = resolveLineCategoryDiscount(line)
      const sellingPrice = calculateVehicleSellingPrice(line.mrp, categoryDiscountPercent)
      const sellingValue = calculateVehicleSellingValue(line.mrp, qty, categoryDiscountPercent)

      return [
        JSON.stringify(line),
        line.productName,
        line.productSku,
        line.productId,
        line.sourceBatchNo,
        line.sourceBatchId,
        line.batchNo,
        line.batchNumber,
        line.stockBatchId,
        product?.name,
        product?.sku,
        product?.barcode,
        qty,
        formatNumber(qty),
        unitCost,
        formatLKR(unitCost),
        sellingPrice,
        formatLKR(sellingPrice),
        line.mrp,
        formatLKR(line.mrp),
        sellingValue,
        formatLKR(sellingValue),
      ].some((value) => String(value || '').toLowerCase().includes(query))
    })
  }, [lineSearch, movement?.lines, productById, categoryDiscountByCategoryId])

  // Lines for the same product AND the same MRP are just different physical batches of an
  // otherwise identical row — display-only, shows them as one merged row (qty summed) instead of
  // one row per batch. Lines for the same product at DIFFERENT MRPs stay as separate rows, since
  // that's a real difference (a price change between loadings), not clutter. The underlying data
  // and every admin action (edit/remove/audit) still operate on the real individual lines — a
  // merged row just expands to reveal them, it never changes what's actually stored.
  const groupKeyOf = (line) => `${line.productId}::${line.mrp}`
  const lineGroups = useMemo(() => {
    const map = new Map()
    for (const line of filteredLines) {
      const key = groupKeyOf(line)
      if (!map.has(key)) map.set(key, [])
      map.get(key).push(line)
    }
    return map
  }, [filteredLines])

  function toggleLineGroup(key) {
    setExpandedLineGroups((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  // The rows actually rendered: a merged synthetic summary row (qty summed, cost averaged) for
  // each un-expanded multi-batch group, or every real line for a single-batch or expanded group.
  const groupedLines = useMemo(() => {
    const rows = []
    for (const [key, group] of lineGroups) {
      if (group.length === 1) {
        rows.push(group[0])
        continue
      }
      if (expandedLineGroups.has(key)) {
        // Expanded: show every real batch line individually (edit/remove still work exactly as
        // before, since these are the actual lines, not synthetic ones), tagged so each one can
        // offer a "collapse back" affordance.
        rows.push(...group.map((l) => ({ ...l, _expandedGroupKey: key, _expandedGroupSize: group.length })))
        continue
      }
      const totalQty = group.reduce((sum, l) => sum + Number(l.qtySmallest || 0), 0)
      const weightedCost = totalQty
        ? group.reduce((sum, l) => sum + Number(l.unitCostSmallest || 0) * Number(l.qtySmallest || 0), 0) / totalQty
        : 0
      rows.push({
        ...group[0],
        id: `merged::${key}`,
        qtySmallest: totalQty,
        unitCostSmallest: weightedCost,
        _mergedGroupKey: key,
        _mergedCount: group.length,
      })
    }
    return rows
  }, [lineGroups, expandedLineGroups])

  // Now based on distinct MRPs per product (after same-MRP batches are merged above) — a product
  // still spread across more than one MRP is the case actually worth a human glancing at, since
  // same-MRP duplicates no longer clutter the table.
  const duplicateProductIds = useMemo(() => {
    const mrpsByProduct = {}
    for (const line of movement?.lines || []) {
      const set = mrpsByProduct[line.productId] || (mrpsByProduct[line.productId] = new Set())
      set.add(line.mrp)
    }
    return new Set(Object.keys(mrpsByProduct).filter((productId) => mrpsByProduct[productId].size > 1))
  }, [movement?.lines])

  useEffect(() => {
    setLineSearch('')
  }, [id])

  useEffect(() => {
    let active = true

    masterService
      .listAllDeliveryRuns({ pageSize: 100 })
      .then((items) => {
        if (active) setDeliveryRuns(items || [])
      })
      .catch(() => {
        if (active) setDeliveryRuns([])
      })

    return () => {
      active = false
    }
  }, [])

  // Audit: which confirmed orders (soon-to-be invoices) currently hold a reservation against
  // this vehicle's stock, per product — so a loading line's real "spoken for" quantity is visible
  // right where staff are already looking, not just discoverable via Sales > Stuck Reservations.
  useEffect(() => {
    if (isUnloading || status !== 'Applied' || !movement?.vehicleLocationId) {
      setReservationsByProductId({})
      setReservationsLoaded(false)
      return undefined
    }
    let active = true
    salesService
      .listStuckReservations()
      .then((orders) => {
        if (!active) return
        const byProduct = {}
        for (const order of orders || []) {
          if (order.vehicleLocationId !== movement.vehicleLocationId) continue
          for (const line of order.lines || []) {
            if (!byProduct[line.productId]) byProduct[line.productId] = []
            byProduct[line.productId].push({
              orderNumber: order.orderNumber,
              qty: line.quantityReserved,
            })
          }
        }
        setReservationsByProductId(byProduct)
        setReservationsLoaded(true)
      })
      .catch(() => {
        // Not permitted to see this, or the lookup failed — the page still works without it.
        if (active) {
          setReservationsByProductId({})
          setReservationsLoaded(false)
        }
      })
    return () => {
      active = false
    }
  }, [isUnloading, status, movement?.vehicleLocationId])

  // Audit: which invoices already sold this product off this loading, and how much of what
  // was loaded is left — the actual consumption ledger, not just live reservations.
  useEffect(() => {
    if (isUnloading || status !== 'Applied' || !id) {
      setSalesReportByProductId({})
      setSalesReportLoaded(false)
      return undefined
    }
    let active = true
    inventoryService
      .getVehicleLoadingSalesReport(id)
      .then((report) => {
        if (!active) return
        const byProduct = {}
        for (const line of report?.lines || []) {
          byProduct[line.productId] = {
            qtySold: line.qtySold,
            qtyRemaining: line.qtyRemaining,
            qtyCorrectedAway: line.qtyCorrectedAway || 0,
            invoices: line.invoices || [],
            otherMovements: line.otherMovements || [],
          }
        }
        setSalesReportByProductId(byProduct)
        setSalesReportLoaded(true)
      })
      .catch(() => {
        if (active) {
          setSalesReportByProductId({})
          setSalesReportLoaded(false)
        }
      })
    return () => {
      active = false
    }
  }, [isUnloading, status, id])

  useEffect(() => {
    const createdByUserId = movement?.createdByUserId
    if (!createdByUserId) {
      setCreatedByName('')
      return undefined
    }

    let active = true
    setCreatedByName('')

    usersService
      .getUser(createdByUserId)
      .then((user) => {
        if (active) setCreatedByName(user?.username || '')
      })
      .catch(() => {
        if (active) setCreatedByName('')
      })

    return () => {
      active = false
    }
  }, [movement?.createdByUserId])

  useEffect(() => {
    const productIds = [
      ...new Set((movement?.lines || []).map((line) => line.productId).filter(Boolean)),
    ]

    if (!productIds.length) {
      setProductById({})
      setIsLoadingProducts(false)
      return undefined
    }

    let active = true
    setProductById({})
    setIsLoadingProducts(true)

    masterService
      .getProductsByIds(productIds)
      .then((fetchedProducts) => {
        if (!active) return
        setProductById(Object.fromEntries(fetchedProducts.map((product) => [product.id, product])))
      })
      .finally(() => {
        if (active) setIsLoadingProducts(false)
      })

    return () => {
      active = false
    }
  }, [movement?.lines])

  // Category discount is a standing, category-wide rate (not tied to a customer/order), so unlike
  // SKU/special discounts it's already knowable at load/unload time. Resolved per-category via the
  // same single-category endpoint InvoiceCreatorPage already uses successfully for real invoicing
  // (masterService.getCategoryDiscount), rather than listing+matching client-side, cached by
  // category id so each distinct category is only fetched once.
  useEffect(() => {
    const neededCategoryIds = new Set()
    for (const line of movement?.lines || []) {
      const categoryId = productById[line.productId]?.categoryId
      if (categoryId) neededCategoryIds.add(categoryId)
    }
    const missing = [...neededCategoryIds].filter(
      (categoryId) => !fetchedCategoryDiscountIdsRef.current.has(categoryId)
    )
    if (!missing.length) return undefined
    missing.forEach((categoryId) => fetchedCategoryDiscountIdsRef.current.add(categoryId))

    let active = true
    Promise.all(
      missing.map((categoryId) => masterService.getCategoryDiscount(categoryId).catch(() => null))
    ).then((results) => {
      if (!active) return
      setCategoryDiscountByCategoryId((current) => {
        const next = { ...current }
        missing.forEach((categoryId, index) => {
          next[categoryId] = results[index] || 0
        })
        return next
      })
    })
    return () => {
      active = false
    }
  }, [movement?.lines, productById])

  async function handleApply(event) {
    event.preventDefault()
    try {
      await applyMovement.mutateAsync(id)
      setIsApplyModalOpen(false)
      navigate(basePath)
    } catch {
      /* The mutation hook displays the API error. */
    }
  }

  async function handleAutoRepair() {
    try {
      await autoRepairLoadingLines.mutateAsync()
    } catch {
      /* The mutation hook displays the API error. */
    }
  }

  async function handleAutoFixDraft() {
    if (
      !window.confirm(
        "Check every line against the vehicle's current stock, and automatically shrink or drop any line that no longer has enough? This only touches lines that are short — everything else in the draft is left as-is.",
        { tone: 'info', title: 'Check & Fix Stock Shortfalls', confirmLabel: 'Check & Fix' }
      )
    )
      return
    try {
      const result = await autoFixUnloadingDraft.mutateAsync()
      const changed = (result || []).filter((l) => l.action !== 'Ok')
      if (changed.length) {
        const summary = changed
          .map((l) =>
            l.action === 'Removed'
              ? `${l.productSku}: removed (vehicle has 0 available)`
              : `${l.productSku}: reduced from ${l.requestedQty} to ${l.availableQty}`
          )
          .join('\n')
        window.alert(`Fixed ${changed.length} line(s):\n\n${summary}\n\nYou can now try Apply again.`)
      } else {
        window.alert("All lines already match the vehicle's current stock — nothing to fix.")
      }
    } catch {
      /* The mutation hook displays the API error. */
    }
  }

  async function handleRestoreStock() {
    if (
      !window.confirm(
        'Re-credit the vehicle with this loading\'s stock from Main? Only do this if the vehicle is genuinely empty right now (e.g. after an accidental unload) — this moves real stock. Lines already restored on an earlier run are skipped automatically, so it\'s safe to run again to pick up anything that was short on stock before.'
      )
    )
      return
    try {
      await restoreLoadingStock.mutateAsync()
    } catch {
      /* The mutation hook displays the API error. */
    }
  }

  async function handleCancel(event) {
    event.preventDefault()
    if (!cancelReason.trim()) return toast.error('A cancellation reason is required.')

    try {
      await cancelMovement.mutateAsync({ id, reason: cancelReason.trim() })
      setIsCancelModalOpen(false)
      navigate(basePath)
    } catch {
      /* The mutation hook displays the API error. */
    }
  }

  if (isLoading)
    return (
      <div className="panel p-8 text-sm text-text-muted">
        Loading vehicle {kind.toLowerCase()}...
      </div>
    )
  if (!movement)
    return (
      <EmptyState
        icon={<PackageX className="size-8" />}
        title={`Vehicle ${kind.toLowerCase()} not found`}
        description="The selected inventory movement could not be loaded."
      />
    )

  const number = movement[isUnloading ? 'unloadingNo' : 'loadingNo'] || movement.id
  const movementDate = movement[isUnloading ? 'unloadingDate' : 'loadingDate']
  const deliveryRun = movement?.deliveryRunId ? deliveryRunById[movement.deliveryRunId] : null
  const deliveryRunLabel = deliveryRun
    ? `${deliveryRun.code} - ${deliveryRun.name}`
    : movement.deliveryRunId || 'Not assigned'
  const collectorLabel = movement.collectorId
    ? collectors.find((c) => c.id === movement.collectorId)?.name || movement.collectorId
    : 'Not assigned'
  const isDraft = status === 'Draft'
  const actionPending =
    applyMovement.isPending ||
    cancelMovement.isPending ||
    autoRepairLoadingLines.isPending ||
    autoFixUnloadingDraft.isPending
  const totalQty = (movement.lines || []).reduce(
    (sum, line) => sum + Number(line.qtySmallest || 0),
    0
  )
  const totalSellingValue = (movement.lines || []).reduce(
    (sum, line) =>
      sum + calculateVehicleSellingValue(line.mrp, line.qtySmallest, resolveLineCategoryDiscount(line)),
    0
  )
  const totalUnitCostValue = (movement.lines || []).reduce(
    (sum, line) =>
      sum + calculateVehicleUnitCostValue(line.unitCostSmallest, line.qtySmallest),
    0
  )

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <header className="panel" style={{ padding: 18 }}>
        <div
          style={{
            alignItems: 'center',
            display: 'flex',
            flexWrap: 'wrap',
            gap: 12,
            justifyContent: 'space-between',
          }}
        >
          <button
            type="button"
            className="button-secondary"
            onClick={() => navigate(basePath)}
            style={{ height: 36 }}
          >
            <ArrowLeft size={16} /> Back to List
          </button>
          {isDraft ? (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
              <button
                type="button"
                className="button-primary"
                disabled={actionPending || !movement.lines?.length}
                onClick={() => setIsApplyModalOpen(true)}
                style={{
                  backgroundColor: 'var(--color-teal)',
                  borderColor: 'var(--color-teal)',
                  color: '#000',
                  fontWeight: 700,
                  height: 38,
                  padding: '0 16px',
                }}
              >
                <CheckCircle2 size={16} />
                {isUnloading ? 'Unload to Main Inventory' : 'Load to Vehicle'}
              </button>
              {!isUnloading && canManageVehicles ? (
                <button
                  type="button"
                  className="button-secondary"
                  disabled={actionPending || !movement.lines?.length}
                  onClick={handleAutoRepair}
                  title="Fix lines whose batch has been drawn down since it was reserved, by moving them to another batch that currently has stock."
                  style={{ height: 38, padding: '0 16px' }}
                >
                  <Wrench size={16} /> Auto-repair Lines
                </button>
              ) : null}
              {isUnloading && canManageVehicles ? (
                <button
                  type="button"
                  className="button-secondary"
                  disabled={actionPending || !movement.lines?.length}
                  onClick={handleAutoFixDraft}
                  title="Check every line against the vehicle's current stock and automatically shrink or remove any line that's gone short — useful when Apply fails with Insufficient stock."
                  style={{ height: 38, padding: '0 16px' }}
                >
                  <Wrench size={16} /> Check &amp; Fix Stock Shortfalls
                </button>
              ) : null}
              <button
                type="button"
                className="button-secondary"
                disabled={actionPending}
                onClick={() => setIsCancelModalOpen(true)}
                style={{
                  color: 'var(--color-danger)',
                  borderColor: 'var(--color-danger)',
                  height: 38,
                  padding: '0 16px',
                }}
              >
                <XCircle size={16} /> Cancel {kind}
              </button>
            </div>
          ) : null}
        </div>

        <hr
          style={{
            border: 'none',
            borderBottom: '1px solid var(--color-border)',
            margin: '16px 0',
          }}
        />

        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ alignItems: 'center', display: 'flex', flexWrap: 'wrap', gap: 10 }}>
            <h1
              className="mono"
              style={{ color: 'var(--color-text-primary)', fontSize: 24, fontWeight: 800 }}
            >
              {number}
            </h1>
            <StatusBadge status={status} />
          </div>
          <p style={{ color: 'var(--color-text-muted)', fontSize: 13 }}>
            Vehicle {kind.toLowerCase()} inventory movement
          </p>
        </div>
      </header>

      {isDraft ? (
        <section
          style={{
            background: 'rgba(245, 158, 11, 0.08)',
            border: '1px solid rgba(245, 158, 11, 0.3)',
            borderRadius: 10,
            padding: '12px 14px',
          }}
        >
          <p style={{ color: 'var(--color-amber)', fontSize: 13, fontWeight: 700 }}>
            Draft — inventory has not moved yet
          </p>
          <p style={{ color: 'var(--color-text-muted)', fontSize: 12, marginTop: 3 }}>
            Review the vehicle and batch quantities below, then apply or cancel this draft.
          </p>
        </section>
      ) : null}

      {status === 'Applied' ? (
        <section className="rounded-lg border border-green-700/50 bg-green-500/10 p-4 text-sm text-green-300">
          <div className="flex items-center gap-2 font-semibold">
            <CheckCircle2 size={17} /> Applied
          </div>
          <p className="mt-1 text-green-300/80">
            Stock has been moved{' '}
            {isUnloading
              ? 'from the vehicle to main inventory'
              : 'from main inventory to the vehicle'}
            .
          </p>
        </section>
      ) : null}

      {showAdminLineControls ? (
        <section className="rounded-lg border border-amber-700/50 bg-amber-500/10 p-4 text-sm text-amber-300">
          <p className="font-semibold">Admin override</p>
          <p className="mt-1 text-amber-200/80">
            {isUnloading
              ? "You can edit or remove lines on this applied unloading. Doing so reverses the associated stock movement — it's blocked if that stock has already moved on elsewhere."
              : "You can add, edit, or remove lines on this applied loading. Adding or editing moves real stock from main to the vehicle immediately; editing or removing an existing line reverses its movement first — it's blocked if that stock has already moved on elsewhere."}
          </p>
        </section>
      ) : null}

      {showAdminLineControls && !isUnloading ? (
        <section className="rounded-lg border border-amber-700/50 bg-amber-500/10 p-4 text-sm text-amber-300">
          <p className="font-semibold">Vehicle physically empty despite "Applied"?</p>
          <p className="mt-1 text-amber-200/80">
            Use this only if a completed vehicle unload already moved this loading's stock back to
            Main for real (so the vehicle is physically empty even though this loading shows
            "Applied") — e.g. an accidental unload that "Mark Unloaded"/"Unmark" can't reverse, since
            those only change the label, never the stock. This re-credits the vehicle from Main, one
            line at a time. Safe to run more than once: a line that already succeeded is never
            re-applied — only lines still waiting (because Main didn't have enough stock yet) get
            retried on a later run.
          </p>
          {movement.restoredOn ? (
            <p className="mt-2 text-amber-200/60" style={{ fontSize: 12 }}>
              Last run: {formatDateTime(movement.restoredOn)}
            </p>
          ) : null}
          <button
            type="button"
            className="button-secondary"
            disabled={restoreLoadingStock.isPending}
            onClick={handleRestoreStock}
            style={{ marginTop: 10, height: 36, padding: '0 14px' }}
          >
            <RotateCcw size={15} />
            {restoreLoadingStock.isPending
              ? 'Restoring...'
              : movement.restoredOn
                ? 'Retry restoring remaining stock'
                : 'Restore vehicle stock'}
          </button>

          {restoreLoadingStock.data ? (
            <div
              style={{
                marginTop: 14,
                paddingTop: 14,
                borderTop: '1px solid rgba(245, 158, 11, 0.3)',
              }}
            >
              <p className="font-semibold" style={{ color: 'var(--color-text-primary)' }}>
                Last restore result
              </p>
              <ul className="mt-1" style={{ fontSize: 13, color: 'var(--color-text-muted)' }}>
                <li>{restoreLoadingStock.data.linesRestored ?? 0} line(s) restored just now</li>
                <li>
                  {restoreLoadingStock.data.linesAlreadyRestored ?? 0} line(s) already restored on an
                  earlier run (skipped, not re-applied)
                </li>
                <li>{restoreLoadingStock.data.linesSkipped ?? 0} line(s) still not restored</li>
              </ul>
              {restoreLoadingStock.data.skipped?.length ? (
                <div style={{ marginTop: 10 }}>
                  <p style={{ fontSize: 12, fontWeight: 700, color: 'var(--color-danger)' }}>
                    Not restored — not enough stock at Main right now (retry once more arrives):
                  </p>
                  <ul style={{ marginTop: 4, fontSize: 12, color: 'var(--color-text-muted)' }}>
                    {restoreLoadingStock.data.skipped.map((s) => (
                      <li key={s.lineId}>
                        {s.productSku} — qty {s.qtySmallest}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {restoreLoadingStock.data.duplicateProductSkus?.length ? (
                <div style={{ marginTop: 10 }}>
                  <p style={{ fontSize: 12, fontWeight: 700, color: 'var(--color-amber)' }}>
                    These products had more than one line in this loading — each was restored
                    separately. Worth checking the vehicle's actual stock isn't doubled up:
                  </p>
                  <p style={{ marginTop: 4, fontSize: 12, color: 'var(--color-text-muted)' }}>
                    {restoreLoadingStock.data.duplicateProductSkus.join(', ')}
                  </p>
                </div>
              ) : null}
            </div>
          ) : null}
        </section>
      ) : null}

      <section className="panel" style={{ padding: 18 }}>
        <div style={{ marginBottom: 14 }}>
          <p className="eyebrow">Movement Details</p>
          <h2
            style={{
              color: 'var(--color-text-primary)',
              fontSize: 16,
              fontWeight: 750,
              marginTop: 4,
            }}
          >
            {kind} Summary
          </h2>
        </div>
        <div
          className="responsive-field-grid"
          style={{
            display: 'grid',
            gap: 12,
            gridTemplateColumns: 'repeat(5, minmax(150px, 1fr))',
          }}
        >
          <InfoTile
            label="Vehicle"
            value={vehicle ? vehicleLabel(vehicle) : movement.vehicleLocationId}
          />
          {isUnloading ? (
            <InfoTile
              label="Applied Loading"
              value={movement.vehicleLoadingNo || movement.vehicleLoadingId || 'Not assigned'}
              mono
            />
          ) : null}
          <InfoTile label="Delivery Run" value={deliveryRunLabel} />
          {isUnloading ? <InfoTile label="Collector" value={collectorLabel} /> : null}
          <InfoTile label={`${kind} Date`} value={formatDateTime(movementDate)} mono />
          <InfoTile
            label="Created By"
            value={createdByName || formatUserId(movement.createdByUserId)}
            mono={!createdByName}
          />
          <InfoTile label="Applied On" value={formatDateTime(movement.appliedOn)} mono />
          <InfoTile label="Total Lines" value={movement.lines?.length ?? 0} mono />
          <InfoTile label="Total Selling Value" value={formatLKR(totalSellingValue)} mono />
          <InfoTile label="Total Unit Cost Value" value={formatLKR(totalUnitCostValue)} mono />
        </div>
        <div
          style={{
            borderTop: '1px solid var(--color-border)',
            marginTop: 16,
            paddingTop: 14,
          }}
        >
          <p className="form-label">Notes</p>
          <p style={{ color: 'var(--color-text-muted)', fontSize: 13, marginTop: 6 }}>
            {movement.notes || `No notes recorded for this vehicle ${kind.toLowerCase()}.`}
          </p>
        </div>
        {movement.cancelReason ? (
          <div
            style={{
              background: 'var(--color-bg-base)',
              border: '1px solid var(--color-border)',
              borderRadius: 8,
              marginTop: 12,
              padding: 12,
            }}
          >
            <p className="form-label">Cancel Reason</p>
            <p style={{ color: 'var(--color-text-muted)', fontSize: 13, marginTop: 6 }}>
              {movement.cancelReason}
            </p>
          </div>
        ) : null}
      </section>

      <section className="panel" style={{ padding: 18 }}>
        <div
          style={{
            alignItems: 'flex-end',
            display: 'flex',
            flexWrap: 'wrap',
            gap: 14,
            justifyContent: 'space-between',
            marginBottom: 14,
          }}
        >
          <div>
            <p className="eyebrow">Stock Lines</p>
            <h2
              style={{
                color: 'var(--color-text-primary)',
                fontSize: 16,
                fontWeight: 750,
                marginTop: 4,
              }}
            >
              Stock Movement Lines
            </h2>
            <p style={{ color: 'var(--color-text-muted)', fontSize: 12, marginTop: 4 }}>
              {lineSearch.trim()
                ? `${filteredLines.length} of ${movement.lines?.length || 0} stock lines match`
                : `${movement.lines?.length || 0} stock line${movement.lines?.length === 1 ? '' : 's'} in this ${kind.toLowerCase()}`}
              {groupedLines.length !== filteredLines.length
                ? ` — shown as ${groupedLines.length} row${groupedLines.length === 1 ? '' : 's'} (same product + MRP merged)`
                : ''}
            </p>
            {duplicateProductIds.size > 0 ? (
              <p style={{ color: 'var(--color-amber)', fontSize: 12, marginTop: 4, fontWeight: 700 }}>
                ⚠ {duplicateProductIds.size} product{duplicateProductIds.size === 1 ? ' has' : 's have'} lines at
                more than one MRP (highlighted below) — worth a check.
              </p>
            ) : null}
          </div>
          <div style={{ alignItems: 'center', display: 'flex', gap: 10 }}>
            {!isUnloading && showAdminLineControls ? (
              <button
                type="button"
                className="button-primary"
                disabled={adminLineActionPending}
                onClick={() => setIsAddLineModalOpen(true)}
                style={{ height: 38, whiteSpace: 'nowrap' }}
              >
                <Plus size={15} /> Add Line
              </button>
            ) : null}
            {movement.lines?.length ? (
            <div
              style={{ minWidth: 240, position: 'relative', width: 'min(100%, 360px)' }}
            >
              <Search
                aria-hidden="true"
                size={15}
                style={{
                  color: 'var(--color-text-muted)',
                  left: 11,
                  pointerEvents: 'none',
                  position: 'absolute',
                  top: '50%',
                  transform: 'translateY(-50%)',
                }}
              />
              <input
                aria-label="Search stock movement lines"
                className="form-input"
                type="text"
                value={lineSearch}
                onChange={(event) => setLineSearch(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') setLineSearch('')
                }}
                placeholder="Search any stock line detail..."
                style={{ height: 38, paddingLeft: 34, paddingRight: lineSearch ? 34 : 10 }}
              />
              {lineSearch ? (
                <button
                  aria-label="Clear stock line search"
                  type="button"
                  onClick={() => setLineSearch('')}
                  style={{
                    alignItems: 'center',
                    background: 'transparent',
                    border: 0,
                    color: 'var(--color-text-muted)',
                    cursor: 'pointer',
                    display: 'flex',
                    padding: 4,
                    position: 'absolute',
                    right: 7,
                    top: '50%',
                    transform: 'translateY(-50%)',
                  }}
                >
                  <X size={15} />
                </button>
              ) : null}
            </div>
          ) : null}
          </div>
        </div>
        {movement.lines?.length ? (
          <div className="responsive-table-shell" style={{ overflowX: 'auto' }}>
            <table
              className="data-table master-table-compact"
              style={{ minWidth: showAdminLineControls || showDraftLineControls ? 1030 : 900, width: '100%' }}
            >
              <thead>
                <tr>
                  <th>Product</th>
                  <th style={{ textAlign: 'right' }}>Qty</th>
                  <th style={{ textAlign: 'right' }}>Unit Cost</th>
                  <th style={{ textAlign: 'right' }}>Cat. Disc %</th>
                  <th style={{ textAlign: 'right' }}>Selling Price</th>
                  <th style={{ textAlign: 'right' }}>MRP</th>
                  <th style={{ textAlign: 'right' }}>Selling Value</th>
                  {showAdminLineControls || showDraftLineControls ? <th style={{ textAlign: 'right' }}>Actions</th> : null}
                </tr>
              </thead>
              <tbody>
                {groupedLines.map((line) => {
                  const productName = line.productName || productById[line.productId]?.name
                  const unitCost = Number(line.unitCostSmallest || 0)
                  const qty = Number(line.qtySmallest || 0)
                  const categoryDiscountPercent = resolveLineCategoryDiscount(line)
                  const sellingPrice = calculateVehicleSellingPrice(line.mrp, categoryDiscountPercent)
                  const sellingValue = calculateVehicleSellingValue(line.mrp, qty, categoryDiscountPercent)
                  const isEditingThisLine = editingLineId === line.id
                  const isPossibleDuplicate = duplicateProductIds.has(line.productId)

                  return (
                    <Fragment key={line.id}>
                    <tr
                      style={
                        isPossibleDuplicate
                          ? { background: 'rgba(245, 158, 11, 0.08)' }
                          : undefined
                      }
                    >
                      <td>
                        <strong style={{ color: 'var(--color-text-primary)', display: 'block' }}>
                          {productName ||
                            (isLoadingProducts ? 'Loading product...' : 'Product name unavailable')}
                        </strong>
                        <span className="product-sku-badge mono">{line.productSku}</span>{' '}
                        {!isUnloading ? (
                          <button
                            type="button"
                            className={
                              auditProductId === line.productId ? 'button-secondary' : 'button-ghost'
                            }
                            onClick={() =>
                              setAuditProductId((current) =>
                                current === line.productId ? null : line.productId
                              )
                            }
                            style={{
                              height: 22,
                              padding: '0 7px',
                              fontSize: 10,
                              marginTop: 4,
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 4,
                            }}
                          >
                            🔒 Audit
                            {(salesReportByProductId[line.productId]?.invoices?.length ||
                              reservationsByProductId[line.productId]?.length) ? (
                              <span
                                className="mono"
                                style={{ color: 'var(--color-amber)', fontWeight: 800 }}
                              >
                                {(salesReportByProductId[line.productId]?.invoices?.length || 0) +
                                  (reservationsByProductId[line.productId]?.length || 0)}
                              </span>
                            ) : null}
                          </button>
                        ) : null}
                        {isPossibleDuplicate ? (
                          <span
                            style={{
                              display: 'inline-block',
                              marginTop: 4,
                              fontSize: 10,
                              fontWeight: 800,
                              color: 'var(--color-amber)',
                            }}
                          >
                            ⚠ also appears at a different MRP
                          </span>
                        ) : null}
                        {line._mergedCount > 1 ? (
                          <button
                            type="button"
                            onClick={() => toggleLineGroup(line._mergedGroupKey)}
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 3,
                              marginTop: 4,
                              background: 'transparent',
                              border: 0,
                              padding: 0,
                              cursor: 'pointer',
                              fontSize: 10,
                              fontWeight: 800,
                              color: 'var(--color-text-muted)',
                            }}
                          >
                            <ChevronRight size={11} /> {line._mergedCount} batches at this MRP — show
                            separately
                          </button>
                        ) : null}
                        {line._expandedGroupKey ? (
                          <button
                            type="button"
                            onClick={() => toggleLineGroup(line._expandedGroupKey)}
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 3,
                              marginTop: 4,
                              background: 'transparent',
                              border: 0,
                              padding: 0,
                              cursor: 'pointer',
                              fontSize: 10,
                              fontWeight: 800,
                              color: 'var(--color-text-muted)',
                            }}
                          >
                            <ChevronDown size={11} /> 1 of {line._expandedGroupSize} batches at this
                            MRP — merge back
                          </button>
                        ) : null}
                      </td>
                      <td className="mono" style={{ textAlign: 'right', fontWeight: 700 }}>
                        {isEditingThisLine ? (
                          <input
                            type="number"
                            min="1"
                            className="form-input"
                            autoFocus
                            value={editingQty}
                            onChange={(event) => setEditingQty(event.target.value)}
                            style={{ height: 30, textAlign: 'right', width: 90 }}
                          />
                        ) : (
                          formatNumber(qty)
                        )}
                        {isUnloading && line.qtyOverrideReason ? (
                          <div
                            style={{ color: 'var(--color-amber)', fontSize: 10, fontWeight: 700, marginTop: 2 }}
                            title={line.qtyOverrideReason}
                          >
                            system expected {formatNumber(line.expectedQtySmallest)}
                          </div>
                        ) : null}
                      </td>
                      <td className="mono" style={{ textAlign: 'right' }}>
                        {formatLKR(unitCost)}
                      </td>
                      <td
                        className="mono"
                        style={{
                          textAlign: 'right',
                          color: categoryDiscountPercent ? 'var(--color-teal)' : 'var(--color-text-muted)',
                        }}
                      >
                        {categoryDiscountPercent ? `${formatNumber(categoryDiscountPercent)}%` : '—'}
                      </td>
                      <td className="mono" style={{ textAlign: 'right' }}>
                        {formatLKR(sellingPrice)}
                      </td>
                      <td className="mono" style={{ textAlign: 'right' }}>
                        {formatLKR(line.mrp)}
                      </td>
                      <td className="mono" style={{ textAlign: 'right', fontWeight: 700 }}>
                        {formatLKR(sellingValue)}
                      </td>
                      {showDraftLineControls ? (
                        <td style={{ textAlign: 'right' }}>
                          {line._mergedCount > 1 ? (
                            <span style={{ fontSize: 11, color: 'var(--color-text-dim)' }}>
                              Expand to edit
                            </span>
                          ) : (
                            <button
                              type="button"
                              aria-label="Remove line"
                              className="button-secondary"
                              disabled={adminLineActionPending}
                              onClick={() => deleteDraftLine(line.id)}
                              style={{ color: 'var(--color-danger)', height: 28, padding: '0 8px' }}
                            >
                              <Trash2 size={13} />
                            </button>
                          )}
                        </td>
                      ) : showAdminLineControls ? (
                        <td style={{ textAlign: 'right' }}>
                          {line._mergedCount > 1 ? (
                            <span style={{ fontSize: 11, color: 'var(--color-text-dim)' }}>
                              Expand to edit
                            </span>
                          ) : isEditingThisLine ? (
                            <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                              <button
                                type="button"
                                className="button-primary"
                                disabled={adminLineActionPending}
                                onClick={() => saveEditingLine(line.id)}
                                style={{ height: 28, fontSize: 11, padding: '0 8px' }}
                              >
                                Save
                              </button>
                              <button
                                type="button"
                                className="button-secondary"
                                disabled={adminLineActionPending}
                                onClick={cancelEditingLine}
                                style={{ height: 28, fontSize: 11, padding: '0 8px' }}
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                              <button
                                type="button"
                                aria-label="Edit line quantity"
                                className="button-secondary"
                                disabled={adminLineActionPending}
                                onClick={() => startEditingLine(line)}
                                style={{ height: 28, padding: '0 8px' }}
                              >
                                <Pencil size={13} />
                              </button>
                              <button
                                type="button"
                                aria-label="Remove line"
                                className="button-secondary"
                                disabled={adminLineActionPending}
                                onClick={() => deleteAppliedLine(line.id)}
                                style={{ color: 'var(--color-danger)', height: 28, padding: '0 8px' }}
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>
                          )}
                        </td>
                      ) : null}
                    </tr>
                    {auditProductId === line.productId ? (
                      <tr>
                        <td
                          colSpan={showAdminLineControls || showDraftLineControls ? 7 : 6}
                          style={{ padding: 0, background: 'var(--color-bg-surface)' }}
                        >
                          <div
                            style={{
                              margin: 8,
                              padding: 12,
                              border: '1px solid var(--color-border)',
                              borderRadius: 8,
                              background: 'var(--color-bg-base)',
                            }}
                          >
                            <strong style={{ display: 'block', marginBottom: 8, fontSize: 12 }}>
                              {productName || line.productSku} — Reservation audit
                            </strong>
                            {status !== 'Applied' ? (
                              <div style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>
                                Only available once this loading is Applied.
                              </div>
                            ) : (
                              <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                                <div>
                                  <div
                                    style={{
                                      display: 'flex',
                                      alignItems: 'center',
                                      justifyContent: 'space-between',
                                      marginBottom: 6,
                                    }}
                                  >
                                    <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--color-text-muted)' }}>
                                      Sold via invoices
                                    </span>
                                    {salesReportLoaded && salesReportByProductId[line.productId] ? (
                                      <span className="mono" style={{ fontSize: 11 }}>
                                        Loaded {formatNumber(qty)} · Sold{' '}
                                        {formatNumber(salesReportByProductId[line.productId].qtySold)}
                                        {salesReportByProductId[line.productId].qtyCorrectedAway > 0 ? (
                                          <> · Corrected away{' '}
                                            {formatNumber(salesReportByProductId[line.productId].qtyCorrectedAway)}
                                          </>
                                        ) : null}{' '}
                                        · Remaining{' '}
                                        {formatNumber(salesReportByProductId[line.productId].qtyRemaining)}
                                      </span>
                                    ) : null}
                                  </div>
                                  {salesReportByProductId[line.productId]?.qtyCorrectedAway > 0 ? (
                                    <p style={{ fontSize: 11, color: 'var(--color-amber)', marginBottom: 6 }}>
                                      ⚠ An invoice below was edited down after it was issued — the
                                      difference was credited back to a different stock batch, not
                                      this one, so it's permanently gone from this loading's Remaining.
                                    </p>
                                  ) : null}
                                  {!salesReportLoaded ? (
                                    <div style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>
                                      Loading sales data…
                                    </div>
                                  ) : (salesReportByProductId[line.productId]?.invoices || []).length ? (
                                    <table className="data-table" style={{ minWidth: 420 }}>
                                      <thead>
                                        <tr>
                                          <th>Invoice</th>
                                          <th>Customer</th>
                                          <th style={{ textAlign: 'right' }}>Qty sold</th>
                                          <th style={{ textAlign: 'right' }}>Corrected away</th>
                                        </tr>
                                      </thead>
                                      <tbody>
                                        {salesReportByProductId[line.productId].invoices.map((inv) => (
                                          <tr key={inv.invoiceId}>
                                            <td className="mono">{inv.invoiceNumber}</td>
                                            <td>{inv.customerName}</td>
                                            <td className="mono" style={{ textAlign: 'right', fontWeight: 700 }}>
                                              {formatNumber(inv.qty)}
                                            </td>
                                            <td
                                              className="mono"
                                              style={{
                                                textAlign: 'right',
                                                color: inv.qtyCorrectedAway > 0 ? 'var(--color-amber)' : 'var(--color-text-dim)',
                                              }}
                                            >
                                              {inv.qtyCorrectedAway > 0 ? formatNumber(inv.qtyCorrectedAway) : '—'}
                                            </td>
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                  ) : (
                                    <div style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>
                                      No invoices have sold this product from this loading yet.
                                    </div>
                                  )}
                                </div>

                                {(salesReportByProductId[line.productId]?.otherMovements || []).length ? (
                                  <div>
                                    <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--color-amber)', marginBottom: 6 }}>
                                      ⚠ Other stock movements on this batch
                                    </div>
                                    <p style={{ fontSize: 11, color: 'var(--color-text-muted)', marginBottom: 6 }}>
                                      This is why Remaining can be less than Loaded minus Sold — something
                                      besides a sale also moved stock off this batch.
                                    </p>
                                    <table className="data-table" style={{ minWidth: 420 }}>
                                      <thead>
                                        <tr>
                                          <th>Movement</th>
                                          <th>Reference</th>
                                          <th style={{ textAlign: 'right' }}>Net Qty</th>
                                        </tr>
                                      </thead>
                                      <tbody>
                                        {salesReportByProductId[line.productId].otherMovements.map((m, i) => (
                                          <tr key={i}>
                                            <td>{movementTypeLabel(m.movementType)}</td>
                                            <td className="mono">
                                              {m.referenceType ? `${m.referenceType} ${m.referenceId}` : '—'}
                                            </td>
                                            <td
                                              className="mono"
                                              style={{
                                                textAlign: 'right',
                                                fontWeight: 700,
                                                color: m.netQty < 0 ? 'var(--color-amber)' : 'var(--color-teal)',
                                              }}
                                            >
                                              {m.netQty > 0 ? '+' : ''}
                                              {formatNumber(m.netQty)}
                                            </td>
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                  </div>
                                ) : null}

                                <div>
                                  <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--color-text-muted)', marginBottom: 6 }}>
                                    Still reserved (confirmed, not yet invoiced)
                                  </div>
                                  {!reservationsLoaded ? (
                                    <div style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>
                                      Loading reservation data…
                                    </div>
                                  ) : (reservationsByProductId[line.productId] || []).length ? (
                                    <table className="data-table" style={{ minWidth: 320 }}>
                                      <thead>
                                        <tr>
                                          <th>Confirmed order</th>
                                          <th style={{ textAlign: 'right' }}>Qty reserved</th>
                                        </tr>
                                      </thead>
                                      <tbody>
                                        {reservationsByProductId[line.productId].map((r, idx) => (
                                          <tr key={`${r.orderNumber}-${idx}`}>
                                            <td className="mono">{r.orderNumber}</td>
                                            <td className="mono" style={{ textAlign: 'right', fontWeight: 700 }}>
                                              {formatNumber(r.qty)}
                                            </td>
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                  ) : (
                                    <div style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>
                                      No confirmed orders currently hold a reservation against this
                                      product on this vehicle.
                                    </div>
                                  )}
                                </div>
                              </div>
                            )}
                          </div>
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                  )
                })}
                {!filteredLines.length ? (
                  <tr>
                    <td
                      colSpan={showAdminLineControls || showDraftLineControls ? 7 : 6}
                      style={{ color: 'var(--color-text-muted)', padding: 24, textAlign: 'center' }}
                    >
                      No stock lines match &ldquo;{lineSearch.trim()}&rdquo;.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState
            icon={<PackageX className="size-8" />}
            title="No stock lines"
            description="No stock movement lines were recorded."
          />
        )}
      </section>

      {isApplyModalOpen ? (
        <Modal
          open={isApplyModalOpen}
          onOpenChange={setIsApplyModalOpen}
          title={isUnloading ? 'Unload to Main Inventory' : 'Load Stock to Vehicle'}
          description="Review the movement details before confirming."
          maxWidth="520px"
          contentStyle={{ borderRadius: 12, overflow: 'hidden', padding: 24 }}
        >
          <form
            onSubmit={handleApply}
            style={{ display: 'flex', flexDirection: 'column', gap: 18 }}
          >
            <div
              style={{
                display: 'grid',
                gap: 10,
                gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
              }}
            >
              <InfoTile
                label="Vehicle"
                value={vehicle ? vehicleLabel(vehicle) : movement.vehicleLocationId}
              />
              <InfoTile label="Lines" value={movement.lines?.length || 0} mono />
              <InfoTile label="Total Qty" value={formatNumber(totalQty)} mono />
            </div>
            <div
              style={{
                background: 'rgba(245, 158, 11, 0.1)',
                border: '1px solid rgba(245, 158, 11, 0.35)',
                borderRadius: 8,
                color: 'var(--color-amber)',
                fontSize: 13,
                lineHeight: 1.6,
                padding: 12,
              }}
            >
              <strong style={{ display: 'block', marginBottom: 3 }}>
                Inventory movement warning
              </strong>
              <span style={{ color: 'var(--color-text-muted)' }}>
                {isUnloading
                  ? 'All listed stock will move from the vehicle to main inventory.'
                  : 'All listed stock will move from main inventory to the selected vehicle.'}{' '}
                This action cannot be undone.
              </span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
              <button
                type="button"
                className="button-secondary"
                disabled={applyMovement.isPending}
                onClick={() => setIsApplyModalOpen(false)}
              >
                Keep Draft
              </button>
              <button
                type="submit"
                className="button-primary"
                disabled={applyMovement.isPending}
                style={{
                  backgroundColor: 'var(--color-teal)',
                  borderColor: 'var(--color-teal)',
                  color: '#000',
                  fontWeight: 600,
                }}
              >
                {applyMovement.isPending
                  ? 'Processing...'
                  : isUnloading
                    ? 'Confirm Unloading'
                    : 'Confirm Loading'}
              </button>
            </div>
          </form>
        </Modal>
      ) : null}

      {isCancelModalOpen ? (
        <Modal
          open={isCancelModalOpen}
          onOpenChange={setIsCancelModalOpen}
          title={`Cancel Vehicle ${kind}`}
          maxWidth="520px"
          contentStyle={{ borderRadius: 12, overflow: 'hidden', padding: 24 }}
        >
          <form
            onSubmit={handleCancel}
            style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <label className="form-label" style={{ fontSize: 11 }}>
                Cancellation Reason <span style={{ color: 'var(--color-danger)' }}>*</span>
              </label>
              <textarea
                className="form-input"
                required
                value={cancelReason}
                onChange={(event) => setCancelReason(event.target.value)}
                placeholder={`State the reason why this vehicle ${kind.toLowerCase()} is cancelled...`}
                rows={3}
                style={{
                  padding: 10,
                  borderRadius: 6,
                  border: '1px solid var(--color-border)',
                  color: '#fff',
                  background: 'rgba(0,0,0,0.1)',
                }}
              />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
              <button
                type="button"
                className="button-secondary"
                disabled={cancelMovement.isPending}
                onClick={() => setIsCancelModalOpen(false)}
              >
                Close
              </button>
              <button
                type="submit"
                className="button-primary"
                disabled={cancelMovement.isPending}
                style={{ backgroundColor: 'var(--color-danger)', border: 'none', color: '#fff' }}
              >
                {cancelMovement.isPending ? 'Processing...' : 'Confirm Cancel'}
              </button>
            </div>
          </form>
        </Modal>
      ) : null}

      {!isUnloading && showAdminLineControls ? (
        <AdminAddLoadingLineModal
          open={isAddLineModalOpen}
          onOpenChange={setIsAddLineModalOpen}
          onAdd={addAppliedLine}
          isSubmitting={addAppliedLoadingLine.isPending}
        />
      ) : null}
    </div>
  )
}
