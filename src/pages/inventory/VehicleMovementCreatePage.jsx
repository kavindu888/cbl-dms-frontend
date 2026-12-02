import { useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, ChevronDown, ChevronRight, Lock, PackageSearch, Search, Trash2, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { toast } from 'sonner'
import {
  useApplyVehicleLoading,
  useApplyVehicleUnloading,
  useCreateVehicleLoading,
  useCreateVehicleUnloading,
  useSetVehicleUnloadingCollector,
  useVehicleLoading,
  useVehicleUnloading,
  useVehicles,
} from '@/hooks/useVehicle'
import { useCollectors } from '@/hooks/useCollections'
import { inventoryService } from '@/services/api/inventoryService'
import { masterService } from '@/services/api/masterService'
import { formatDate } from '@/utils/formatDate'
import { formatLKR } from '@/utils/formatCurrency'
import {
  calculateVehicleSellingPrice,
  calculateVehicleSellingValue,
  calculateVehicleUnitCostValue,
  formatNumber,
  getMrp,
  getQtyAvailable,
  getQtyFree,
  getQtyReserved,
  getUnitCost,
  hasVehicleMovementQuantityPrecision,
  normalizeVehicleMovementQuantity,
  resultId,
  returnReasonLabel,
  unloadingTypeLabel,
  vehicleLabel,
} from './vehicleMovementUtils'

function todayInputValue() {
  const today = new Date()
  const year = today.getFullYear()
  const month = String(today.getMonth() + 1).padStart(2, '0')
  const day = String(today.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export default function VehicleMovementCreatePage({ kind, basePath }) {
  const isUnloading = kind === 'Unloading'
  const navigate = useNavigate()
  const { id: routeDraftId } = useParams()
  const queryClient = useQueryClient()
  const isEditingDraft = Boolean(routeDraftId)
  const { data: vehicles = [], isLoading: isLoadingVehicles } = useVehicles()
  const createLoading = useCreateVehicleLoading()
  const createUnloading = useCreateVehicleUnloading()
  const applyLoading = useApplyVehicleLoading()
  const applyUnloading = useApplyVehicleUnloading()
  const setCollector = useSetVehicleUnloadingCollector(routeDraftId)
  const { data: collectors = [] } = useCollectors()

  const [vehicleId, setVehicleId] = useState('')
  const [vehicleLoadingId, setVehicleLoadingId] = useState('')
  // 'loading': unload is linked to one specific applied loading — only that loading's own batches
  // can be added (server-enforced). 'general': sweeps up everything currently on the vehicle,
  // regardless of which loading put it there — needed for leftover stock from a loading that never
  // got its own dedicated unload, which is otherwise invisible/unreachable from this screen.
  const [unloadMode, setUnloadMode] = useState('loading')
  const [deliveryRunId, setDeliveryRunId] = useState('')
  const [loadingDate, setLoadingDate] = useState(todayInputValue())
  const [unloadingDate, setUnloadingDate] = useState(todayInputValue())
  const [collectorId, setCollectorId] = useState('')
  const [notes, setNotes] = useState('')
  const [draftId, setDraftId] = useState(routeDraftId || '')
  const [lines, setLines] = useState([])
  const [stockLineSearch, setStockLineSearch] = useState('')
  const [expandedStockLineGroups, setExpandedStockLineGroups] = useState(new Set())
  const [products, setProducts] = useState([])
  const [categoryDiscountByCategoryId, setCategoryDiscountByCategoryId] = useState({})
  const fetchedCategoryDiscountIdsRef = useRef(new Set())
  const [productSearch, setProductSearch] = useState('')
  const [selectedProductId, setSelectedProductId] = useState('')
  const [batches, setBatches] = useState([])
  const [selectedBatchId, setSelectedBatchId] = useState('')
  const [qty, setQty] = useState('')
  const [unloadingType, setUnloadingType] = useState(1)
  const [returnReason, setReturnReason] = useState('')
  const [isLoadingProducts, setIsLoadingProducts] = useState(false)
  const [isLoadingBatches, setIsLoadingBatches] = useState(false)
  const [isSoftRefreshingBatches, setIsSoftRefreshingBatches] = useState(false)
  const [isAddingLine, setIsAddingLine] = useState(false)
  const [batchRefreshToken, setBatchRefreshToken] = useState(0)
  const [deliveryRuns, setDeliveryRuns] = useState([])
  const [appliedLoadings, setAppliedLoadings] = useState([])
  const [hydrateLinesFromServer, setHydrateLinesFromServer] = useState(Boolean(routeDraftId))
  const skipResetForVehicleLoadingIdRef = useRef(null)
  const [allActiveBatches, setAllActiveBatches] = useState([])
  const [isLoadingAllBatches, setIsLoadingAllBatches] = useState(false)
  const [selectedRemainingIds, setSelectedRemainingIds] = useState(() => new Set())
  // Physical-count overrides keyed by batch id: lets the user enter what was actually counted off
  // the vehicle when it differs from the system's expected (sellable) qty — see handleBulkAddRemaining.
  const [remainingQtyOverrides, setRemainingQtyOverrides] = useState({})
  const [isBulkAdding, setIsBulkAdding] = useState(false)
  const [expandedRemainingGroups, setExpandedRemainingGroups] = useState(() => new Set())
  // Per-product loaded/sold/remaining for the selected loading, so an admin unloading "from this
  // loading" can see WHY a batch's Available Qty is what it is — e.g. a batch sitting at its full
  // loaded quantity even though this product sold elsewhere, because the sale was drawn (FEFO) from
  // a different, older batch of the same product still sitting on the same vehicle.
  const [loadingSalesReport, setLoadingSalesReport] = useState({})

  const { data: resumedLoading, isFetching: isFetchingLoading } = useVehicleLoading(
    !isUnloading && hydrateLinesFromServer ? draftId : undefined
  )
  const { data: resumedUnloading, isFetching: isFetchingUnloading } = useVehicleUnloading(
    isUnloading && hydrateLinesFromServer ? draftId : undefined
  )

  useEffect(() => {
    if (routeDraftId) {
      setDraftId(routeDraftId)
      setHydrateLinesFromServer(true)
    }
  }, [routeDraftId])

  useEffect(() => {
    const movement = isUnloading ? resumedUnloading : resumedLoading
    if (!hydrateLinesFromServer || !movement) return
    if (isAddingLine || (isUnloading ? isFetchingUnloading : isFetchingLoading)) return
    if (isUnloading) {
      const linkedLoadingId = movement.vehicleLoadingId || ''
      setUnloadMode(linkedLoadingId ? 'loading' : 'general')
      if (linkedLoadingId) {
        skipResetForVehicleLoadingIdRef.current = linkedLoadingId
        setVehicleLoadingId(linkedLoadingId)
      } else {
        skipResetForVehicleLoadingIdRef.current = movement.vehicleLocationId || ''
        setVehicleId(movement.vehicleLocationId || '')
      }
      setUnloadingDate(String(movement.unloadingDate || '').slice(0, 10) || todayInputValue())
      setCollectorId(movement.collectorId || '')
    } else {
      setVehicleId(movement.vehicleLocationId || '')
      setDeliveryRunId(movement.deliveryRunId || '')
      setLoadingDate(String(movement.loadingDate || '').slice(0, 10) || todayInputValue())
    }
    setNotes(movement.notes || '')
    setLines(
      (movement.lines || []).map((line) => ({
        id: line.id,
        productId: line.productId,
        // The loading/unloading line DTO doesn't carry a product name (only sku/id) — resolved
        // against the loaded product catalog at render time instead, see resolveLineProductName.
        productName: line.productName || '',
        productSku: line.productSku,
        sourceBatchNo: line.sourceBatchNo,
        qtySmallest: line.qtySmallest,
        expectedQtySmallest: line.expectedQtySmallest,
        qtyOverrideReason: line.qtyOverrideReason,
        unitCostSmallest: line.unitCostSmallest,
        mrp: line.mrp,
        unloadingType: line.unloadingType,
        returnReason: line.returnReason,
      }))
    )
    setHydrateLinesFromServer(false)
  }, [
    hydrateLinesFromServer,
    isAddingLine,
    isFetchingLoading,
    isFetchingUnloading,
    isUnloading,
    resumedLoading,
    resumedUnloading,
  ])

  useEffect(() => {
    let active = true
    async function loadProducts() {
      setIsLoadingProducts(true)
      try {
        const items = await masterService.listAllProducts({ pageSize: 100, status: 'Active' })
        if (active) setProducts(items || [])
      } catch (error) {
        if (active) toast.error(error.message || 'Unable to load products.')
      } finally {
        if (active) setIsLoadingProducts(false)
      }
    }
    loadProducts()
    return () => {
      active = false
    }
  }, [])


  useEffect(() => {
    let active = true
    async function loadDeliveryRuns() {
      try {
        const items = await masterService.listAllDeliveryRuns({ activeOnly: true, pageSize: 100 })
        if (active) setDeliveryRuns(items || [])
      } catch (error) {
        if (active) toast.error(error.message || 'Unable to load delivery runs.')
      }
    }
    loadDeliveryRuns()

    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    if (!isUnloading) return undefined

    let active = true
    async function loadAppliedLoadings() {
      try {
        const items = await inventoryService.listVehicleLoadings({ status: 2 })
        // Status "Applied" alone isn't enough — it stays Applied forever, even after the vehicle
        // has already been fully unloaded (unloadedOn gets set separately, see
        // VehicleLoading.MarkUnloaded). Without this filter, every loading that's ever existed
        // piles up in this list; only ones still worth picking for a future unload belong here.
        if (active) setAppliedLoadings((items || []).filter((item) => !item.unloadedOn))
      } catch {
        if (active) setAppliedLoadings([])
      }
    }
    loadAppliedLoadings()

    return () => {
      active = false
    }
  }, [isUnloading])

  useEffect(() => {
    if (!isUnloading) return undefined

    let active = true
    async function loadAllActiveBatches() {
      setIsLoadingAllBatches(true)
      try {
        const rows = await inventoryService.listActiveStockBatches()
        if (active) setAllActiveBatches(rows || [])
      } catch (error) {
        if (active) {
          setAllActiveBatches([])
          toast.error(error.message || 'Unable to load vehicle stock.')
        }
      } finally {
        if (active) setIsLoadingAllBatches(false)
      }
    }
    loadAllActiveBatches()

    return () => {
      active = false
    }
  }, [isUnloading, batchRefreshToken])

  useEffect(() => {
    if (!selectedProductId || (isUnloading && !vehicleId)) {
      setBatches([])
      setSelectedBatchId('')
      return
    }
    let active = true
    async function loadBatches() {
      setIsLoadingBatches(true)
      try {
        const rows = await inventoryService.listStockBatches(
          selectedProductId,
          isUnloading ? { locationId: vehicleId } : {}
        )
        const loading = appliedLoadings.find((item) => item.id === vehicleLoadingId)
        const loadingBatchPrefix = loading?.loadingNo ? `VL-${loading.loadingNo}-` : ''
        const availableRows = rows.filter((batch) => getQtyAvailable(batch) > 0)
        const scopedRows =
          isUnloading && loadingBatchPrefix
            ? availableRows.filter((batch) =>
                String(batch.batchNo || '').startsWith(loadingBatchPrefix)
              )
            : availableRows
        if (active) setBatches(scopedRows)
      } catch (error) {
        if (active) {
          setBatches([])
          toast.error(error.message || 'Unable to load batches.')
        }
      } finally {
        if (active) setIsLoadingBatches(false)
      }
    }
    loadBatches()
    setSelectedBatchId('')
    setQty('')
    return () => {
      active = false
    }
  }, [appliedLoadings, isUnloading, selectedProductId, vehicleId, vehicleLoadingId, batchRefreshToken])

  // Manual + periodic refresh that only updates the numbers — unlike the effect above, this never
  // resets selectedBatchId/qty, so it's safe to call while the user has a batch picked and is mid-way
  // through typing a quantity. Lets staff see another concurrent user's reservation/deduction show up
  // without losing their in-progress input.
  // Uses its own loading flag (not isLoadingBatches) so this background/periodic refresh doesn't
  // blank the table's rows out to a "Loading batches..." row every 15s — that flag is reserved for
  // the initial fetch, where replacing the table is expected.
  async function refreshBatches() {
    if (!selectedProductId || (isUnloading && !vehicleId)) return
    setIsSoftRefreshingBatches(true)
    try {
      const rows = await inventoryService.listStockBatches(
        selectedProductId,
        isUnloading ? { locationId: vehicleId } : {}
      )
      const loading = appliedLoadings.find((item) => item.id === vehicleLoadingId)
      const loadingBatchPrefix = loading?.loadingNo ? `VL-${loading.loadingNo}-` : ''
      const availableRows = rows.filter((batch) => getQtyAvailable(batch) > 0)
      const scopedRows =
        isUnloading && loadingBatchPrefix
          ? availableRows.filter((batch) => String(batch.batchNo || '').startsWith(loadingBatchPrefix))
          : availableRows
      setBatches(scopedRows)
    } catch (error) {
      toast.error(error.message || 'Unable to refresh batches.')
    } finally {
      setIsSoftRefreshingBatches(false)
    }
  }

  useEffect(() => {
    if (!isUnloading || unloadMode !== 'loading' || !vehicleLoadingId) {
      setLoadingSalesReport({})
      return undefined
    }
    let active = true
    inventoryService
      .getVehicleLoadingSalesReport(vehicleLoadingId)
      .then((report) => {
        if (!active) return
        const byProduct = {}
        for (const line of report?.lines || []) {
          byProduct[line.productId] = {
            qtyLoaded: line.qtyLoaded,
            qtySold: line.qtySold,
            qtyRemaining: line.qtyRemaining,
          }
        }
        setLoadingSalesReport(byProduct)
      })
      .catch(() => {
        if (active) setLoadingSalesReport({})
      })
    return () => {
      active = false
    }
  }, [isUnloading, unloadMode, vehicleLoadingId])

  async function refreshAllActiveBatches() {
    if (!isUnloading) return
    try {
      const rows = await inventoryService.listActiveStockBatches()
      setAllActiveBatches(rows || [])
    } catch {
      /* Keep showing the last known list on a transient refresh failure. */
    }
  }

  useEffect(() => {
    const interval = setInterval(() => {
      refreshBatches()
      refreshAllActiveBatches()
    }, 15000)
    return () => clearInterval(interval)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isUnloading, selectedProductId, vehicleId, vehicleLoadingId, appliedLoadings])

  useEffect(() => {
    if (!isUnloading || unloadMode !== 'loading') return
    const loading = appliedLoadings.find((item) => item.id === vehicleLoadingId)
    setVehicleId(loading?.vehicleLocationId || '')
  }, [appliedLoadings, isUnloading, unloadMode, vehicleLoadingId])

  // Reset in-progress selections when switching applied loading (linked-unload mode).
  useEffect(() => {
    if (!isUnloading || unloadMode !== 'loading') return
    setSelectedProductId('')
    setSelectedBatchId('')
    setProductSearch('')
    setSelectedRemainingIds(new Set())
    if (skipResetForVehicleLoadingIdRef.current === vehicleLoadingId) {
      skipResetForVehicleLoadingIdRef.current = null
      return
    }
    setLines([])
    setDraftId('')
  }, [isUnloading, unloadMode, vehicleLoadingId])

  // Same reset, but for switching vehicle directly (general-unload mode).
  useEffect(() => {
    if (!isUnloading || unloadMode !== 'general') return
    setSelectedProductId('')
    setSelectedBatchId('')
    setProductSearch('')
    setSelectedRemainingIds(new Set())
    if (skipResetForVehicleLoadingIdRef.current === vehicleId) {
      skipResetForVehicleLoadingIdRef.current = null
      return
    }
    setLines([])
    setDraftId('')
  }, [isUnloading, unloadMode, vehicleId])

  // Manual mode switch (not triggered by hydrating an existing draft, which sets unloadMode
  // itself) — always starts a fresh selection since a linked-loading draft and a general draft
  // are different underlying records.
  function switchUnloadMode(mode) {
    if (mode === unloadMode) return
    setUnloadMode(mode)
    setVehicleLoadingId('')
    setVehicleId('')
    setSelectedProductId('')
    setSelectedBatchId('')
    setProductSearch('')
    setSelectedRemainingIds(new Set())
    setLines([])
    setDraftId('')
  }

  const selectedVehicleLoading = appliedLoadings.find((loading) => loading.id === vehicleLoadingId)
  const selectedVehicle = vehicles.find((vehicle) => vehicle.id === vehicleId)
  const selectedDeliveryRun = deliveryRuns.find((run) => run.id === deliveryRunId)
  const unloadingDeliveryRunIds = selectedVehicleLoading?.deliveryRunId
    ? [selectedVehicleLoading.deliveryRunId]
    : []
  const unloadingDeliveryRun =
    unloadingDeliveryRunIds.length === 1
      ? deliveryRuns.find((run) => run.id === unloadingDeliveryRunIds[0])
      : null
  const unloadingDeliveryRunLabel =
    unloadMode === 'general'
      ? 'Not linked to one loading'
      : unloadingDeliveryRunIds.length === 0
      ? 'No applied loading found'
      : unloadingDeliveryRunIds.length > 1
        ? 'Multiple delivery runs'
        : unloadingDeliveryRun
          ? `${unloadingDeliveryRun.code} - ${unloadingDeliveryRun.name}`
          : unloadingDeliveryRunIds[0]
  const selectedProduct = products.find((product) => product.id === selectedProductId)
  // Repeated unloading creates a fresh batch each time, so the same product/MRP fragments into
  // many near-identical rows (same price, different batch no). Group by MRP for picking — a
  // group's "Free Qty" is the sum across its batches, and adding a line draws across them (FEFO
  // by expiry) until the requested quantity is covered, so the picker acts like one combined
  // batch even though each resulting stock line still references its real source batch.
  const groupedBatches = useMemo(() => {
    const groups = new Map()
    for (const batch of batches) {
      const key = Number(getMrp(batch)).toFixed(2)
      if (!groups.has(key)) groups.set(key, { mrp: getMrp(batch), batches: [] })
      groups.get(key).batches.push(batch)
    }
    return Array.from(groups.entries())
      .map(([key, group]) => {
        const available = group.batches.reduce((sum, b) => sum + getQtyAvailable(b), 0)
        const reserved = group.batches.reduce((sum, b) => sum + getQtyReserved(b), 0)
        const free = group.batches.reduce((sum, b) => sum + getQtyFree(b), 0)
        const costs = new Set(group.batches.map((b) => getUnitCost(b)))
        const expiry = group.batches.reduce(
          (earliest, b) =>
            b.expiryDate && (!earliest || new Date(b.expiryDate) < new Date(earliest))
              ? b.expiryDate
              : earliest,
          null
        )
        return {
          id: `mrp-${key}`,
          batchNo:
            group.batches.length > 1
              ? `${group.batches.length} batches`
              : group.batches[0].batchNo,
          batchNos: group.batches.map((b) => b.batchNo).join(', '),
          qtyAvailable: available,
          qtyReserved: reserved,
          sellableQty: free,
          unitCostSmallest: costs.size === 1 ? [...costs][0] : null,
          unitCostVaries: costs.size > 1,
          mrp: group.mrp,
          expiryDate: expiry,
          batches: group.batches,
        }
      })
      .sort((a, b) => (a.expiryDate || '').localeCompare(b.expiryDate || ''))
  }, [batches])
  const selectedBatch = groupedBatches.find((group) => group.id === selectedBatchId)
  const productById = useMemo(
    () => Object.fromEntries(products.map((product) => [product.id, product])),
    [products]
  )
  const productBySku = useMemo(
    () => Object.fromEntries(products.map((product) => [product.sku, product])),
    [products]
  )
  function resolveLineCategoryDiscount(line) {
    const product =
      (line.productId && productById[line.productId]) || productBySku[line.productSku]
    const categoryId = product?.categoryId
    return categoryId ? categoryDiscountByCategoryId[categoryId] || 0 : 0
  }

  // Category discount is a standing, category-wide rate (not tied to a customer/order), so unlike
  // SKU/special discounts it's already knowable at load/unload time. Resolved per-category via the
  // same single-category endpoint InvoiceCreatorPage already uses successfully for real invoicing
  // (masterService.getCategoryDiscount), rather than listing+matching client-side, cached by
  // category id so each distinct category is only fetched once.
  useEffect(() => {
    const neededCategoryIds = new Set()
    for (const line of lines) {
      const product =
        (line.productId && productById[line.productId]) || productBySku[line.productSku]
      if (product?.categoryId) neededCategoryIds.add(product.categoryId)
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
  }, [lines, productById, productBySku])

  function resolveLineProductName(line) {
    return (
      line.productName ||
      (line.productId && productById[line.productId]?.name) ||
      productBySku[line.productSku]?.name ||
      line.productSku
    )
  }
  const filteredStockLines = useMemo(() => {
    const term = stockLineSearch.trim().toLowerCase()
    if (!term) return lines

    return lines.filter((line) => {
      const unitCost = Number(line.unitCostSmallest || 0)
      const lineQty = Number(line.qtySmallest || 0)
      const categoryDiscountPercent = resolveLineCategoryDiscount(line)
      const sellingPrice = calculateVehicleSellingPrice(line.mrp, categoryDiscountPercent)
      const sellingValue = calculateVehicleSellingValue(line.mrp, lineQty, categoryDiscountPercent)

      return [
        JSON.stringify(line),
        line.productName ||
          (line.productId && productById[line.productId]?.name) ||
          productBySku[line.productSku]?.name ||
          line.productSku,
        line.productSku,
        line.productId,
        line.sourceBatchNo,
        lineQty,
        formatNumber(lineQty),
        unitCost,
        formatLKR(unitCost),
        sellingPrice,
        formatLKR(sellingPrice),
        line.mrp,
        formatLKR(line.mrp),
        sellingValue,
        formatLKR(sellingValue),
        unloadingTypeLabel(line.unloadingType),
        returnReasonLabel(line.returnReason),
      ].some((value) => String(value ?? '').toLowerCase().includes(term))
    })
  }, [lines, productById, productBySku, stockLineSearch])

  // Display only — same treatment as the batch picker above and the Applied loading detail page:
  // adding across several batches of the same product/MRP leaves one real stock line per batch, so
  // merge same-product-same-MRP lines into one summed row by default. Remove still targets the
  // real underlying line — a merged row expands to reveal them when one needs removing instead of
  // all of them.
  const stockLineGroupKeyOf = (line) => `${line.productId || line.productSku}::${line.mrp}`
  const stockLineGroups = useMemo(() => {
    const map = new Map()
    for (const line of filteredStockLines) {
      const key = stockLineGroupKeyOf(line)
      if (!map.has(key)) map.set(key, [])
      map.get(key).push(line)
    }
    return map
  }, [filteredStockLines])

  function toggleStockLineGroup(key) {
    setExpandedStockLineGroups((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const groupedStockLines = useMemo(() => {
    const rows = []
    for (const [key, group] of stockLineGroups) {
      if (group.length === 1) {
        rows.push(group[0])
        continue
      }
      if (expandedStockLineGroups.has(key)) {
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
        _mergedLineIds: group.map((l) => l.id),
      })
    }
    return rows
  }, [stockLineGroups, expandedStockLineGroups])

  const filteredProducts = useMemo(() => {
    const term = productSearch.trim().toLowerCase()
    if (!term) return products.slice(0, 30)
    return products
      .filter((product) =>
        `${product.name} ${product.sku} ${product.barcode || ''}`.toLowerCase().includes(term)
      )
      .slice(0, 30)
  }, [productSearch, products])

  // Vehicles currently carrying any sellable stock — the "General Unload" vehicle picker only
  // makes sense for vehicles that actually have something left to unload.
  const vehicleIdsWithStock = useMemo(() => {
    if (!isUnloading) return new Set()
    const ids = new Set()
    for (const batch of allActiveBatches) {
      if (getQtyAvailable(batch) > 0) ids.add(batch.stockLocationId)
    }
    return ids
  }, [isUnloading, allActiveBatches])
  const vehiclesWithStock = useMemo(
    () => vehicles.filter((vehicle) => vehicleIdsWithStock.has(vehicle.id)),
    [vehicles, vehicleIdsWithStock]
  )

  const remainingVehicleItems = useMemo(() => {
    if (!isUnloading || !vehicleId) return []

    const loadingBatchPrefix = selectedVehicleLoading?.loadingNo
      ? `VL-${selectedVehicleLoading.loadingNo}-`
      : ''
    const addedBatchNos = new Set(lines.map((line) => line.sourceBatchNo).filter(Boolean))

    return allActiveBatches
      .filter((batch) => batch.stockLocationId === vehicleId)
      .filter((batch) => getQtyAvailable(batch) > 0)
      .filter((batch) =>
        loadingBatchPrefix ? String(batch.batchNo || '').startsWith(loadingBatchPrefix) : true
      )
      .filter((batch) => !addedBatchNos.has(batch.batchNo))
      .map((batch) => ({
        ...batch,
        productName: products.find((product) => product.id === batch.productId)?.name || batch.productSku,
      }))
      .sort((a, b) => (a.productName || '').localeCompare(b.productName || ''))
  }, [isUnloading, vehicleId, allActiveBatches, selectedVehicleLoading, lines, products])

  // Display only — same treatment as the Applied Loading detail page and the Add Stock Line picker:
  // several batches of the same product at the same MRP are just repeated top-ups (or a loading
  // that created more than one vehicle batch for a product), so merge them into one summed row by
  // default instead of listing every batch separately. Selecting a merged row selects every real
  // batch underneath it — bulk-add still submits one unload line per actual batch, this only changes
  // what's shown. A product that genuinely differs in MRP between batches stays split, since that's
  // a real price difference worth seeing, not clutter.
  const remainingGroupKeyOf = (item) => `${item.productId}::${item.mrp}`
  const remainingGroups = useMemo(() => {
    const map = new Map()
    for (const item of remainingVehicleItems) {
      const key = remainingGroupKeyOf(item)
      if (!map.has(key)) map.set(key, [])
      map.get(key).push(item)
    }
    return map
  }, [remainingVehicleItems])

  function toggleRemainingGroup(key) {
    setExpandedRemainingGroups((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const groupedRemainingItems = useMemo(() => {
    const rows = []
    for (const [key, group] of remainingGroups) {
      if (group.length === 1 || expandedRemainingGroups.has(key)) {
        rows.push(
          ...group.map((item) =>
            group.length > 1 ? { ...item, _expandedGroupKey: key, _expandedGroupSize: group.length } : item
          )
        )
        continue
      }
      const totalAvailable = group.reduce((sum, item) => sum + Number(getQtyAvailable(item) || 0), 0)
      const totalReserved = group.reduce((sum, item) => sum + Number(getQtyReserved(item) || 0), 0)
      const weightedCost = totalAvailable
        ? group.reduce((sum, item) => sum + Number(getUnitCost(item) || 0) * Number(getQtyAvailable(item) || 0), 0) /
          totalAvailable
        : 0
      rows.push({
        ...group[0],
        id: `merged::${key}`,
        qtyAvailable: totalAvailable,
        qtyReserved: totalReserved,
        unitCostSmallest: weightedCost,
        batchNo: `${group.length} batches`,
        _mergedGroupKey: key,
        _mergedCount: group.length,
        _mergedBatchIds: group.map((item) => item.id),
      })
    }
    return rows
  }, [remainingGroups, expandedRemainingGroups])

  const allRemainingSelected =
    remainingVehicleItems.length > 0 &&
    remainingVehicleItems.every((item) => selectedRemainingIds.has(item.id))

  function toggleSelectAllRemaining() {
    setSelectedRemainingIds(
      allRemainingSelected ? new Set() : new Set(remainingVehicleItems.map((item) => item.id))
    )
  }

  function toggleRemainingItem(item) {
    const ids = item._mergedBatchIds || [item.id]
    setSelectedRemainingIds((current) => {
      const next = new Set(current)
      const allSelected = ids.every((id) => next.has(id))
      for (const id of ids) {
        if (allSelected) next.delete(id)
        else next.add(id)
      }
      return next
    })
  }

  const totalQty = lines.reduce((sum, line) => sum + Number(line.qtySmallest || 0), 0)
  const totalSellingValue = lines.reduce(
    (sum, line) =>
      sum + calculateVehicleSellingValue(line.mrp, line.qtySmallest, resolveLineCategoryDiscount(line)),
    0
  )
  const totalUnitCostValue = lines.reduce(
    (sum, line) =>
      sum + calculateVehicleUnitCostValue(line.unitCostSmallest, line.qtySmallest),
    0
  )
  const normalCount = lines.filter(
    (line) => unloadingTypeLabel(line.unloadingType) === 'Normal'
  ).length
  const labelledCount = lines.length - normalCount

  function invalidateMovementQueries(id = draftId) {
    const movementKey = isUnloading ? 'vehicle-unloadings' : 'vehicle-loadings'
    queryClient.invalidateQueries({ queryKey: ['inventory', movementKey] })
    if (id) queryClient.invalidateQueries({ queryKey: ['inventory', movementKey, id] })
    queryClient.invalidateQueries({ queryKey: ['inventory', 'stock'] })
  }

  async function ensureDraft() {
    if (draftId) return draftId
    if (isUnloading && unloadMode === 'loading' && !vehicleLoadingId)
      throw new Error('Select an applied loading first.')
    if (isUnloading && unloadMode === 'general' && !vehicleId)
      throw new Error('Select a vehicle first.')
    if (!isUnloading && !vehicleId) throw new Error('Select a vehicle first.')
    if (!isUnloading && !deliveryRunId) throw new Error('Select a delivery run first.')
    if (!isUnloading && !loadingDate) throw new Error('Select a loading date first.')
    if (isUnloading && !unloadingDate) throw new Error('Select an unloading date first.')
    const result = isUnloading
      ? await createUnloading.mutateAsync({
          vehicleLoadingId: unloadMode === 'loading' ? vehicleLoadingId : null,
          vehicleLocationId: unloadMode === 'general' ? vehicleId : null,
          unloadingDate: `${unloadingDate}T00:00:00Z`,
          notes: notes.trim() || null,
          collectorId: collectorId || null,
        })
      : await createLoading.mutateAsync({
          vehicleLocationId: vehicleId,
          deliveryRunId,
          loadingDate: `${loadingDate}T00:00:00Z`,
          notes: notes.trim() || null,
        })
    const id = resultId(result)
    if (!id) throw new Error(`Draft saved, but the new ${kind.toLowerCase()} id was not returned.`)
    setDraftId(id)
    navigate(`${basePath}/${id}/edit`, { replace: true })
    return id
  }

  async function handleAddLine() {
    if (!selectedVehicle || !selectedProduct || !selectedBatch)
      return toast.error('Select a vehicle, product, and batch first.')
    const enteredQty = Number(qty)
    if (enteredQty <= 0) return toast.error('Enter a quantity greater than zero.')
    if (!isUnloading && enteredQty < 0.0001)
      return toast.error('Enter a quantity of at least 0.0001.')
    if (!isUnloading && !hasVehicleMovementQuantityPrecision(enteredQty))
      return toast.error('Quantity can have no more than 4 decimal places.')
    const requestedQty = isUnloading
      ? enteredQty
      : normalizeVehicleMovementQuantity(enteredQty)
    const selectedBatchFree = isUnloading
      ? getQtyFree(selectedBatch)
      : normalizeVehicleMovementQuantity(getQtyFree(selectedBatch))
    if (requestedQty > selectedBatchFree)
      return toast.error('Quantity cannot exceed sellable (available minus reserved) batch quantity.')
    if (isUnloading && unloadingType === 2 && !returnReason)
      return toast.error('Labelled unloading requires a return reason.')

    setIsAddingLine(true)
    try {
      const id = await ensureDraft()

      // The picker shows one merged row per MRP, but each backend line still needs a single real
      // batch — draw across the group's underlying batches (soonest-expiry first) until the
      // requested quantity is covered. Each resulting line keeps its own batch's true cost/MRP.
      const sortedBatches = [...selectedBatch.batches].sort((a, b) => {
        if (!a.expiryDate) return 1
        if (!b.expiryDate) return -1
        return new Date(a.expiryDate) - new Date(b.expiryDate)
      })

      let remaining = requestedQty
      const addedLines = []
      let anyFailed = false
      for (const batch of sortedBatches) {
        if (remaining <= 0) break
        const batchFree = isUnloading
          ? getQtyFree(batch)
          : normalizeVehicleMovementQuantity(getQtyFree(batch))
        const unroundedDrawQty = Math.min(remaining, batchFree)
        const drawQty = isUnloading
          ? unroundedDrawQty
          : normalizeVehicleMovementQuantity(unroundedDrawQty)
        if (drawQty <= 0) continue

        const payload = {
          productId: selectedProduct.id,
          productSku: selectedProduct.sku,
          sourceBatchId: batch.id,
          qtySmallest: drawQty,
          ...(isUnloading
            ? { unloadingType, returnReason: unloadingType === 2 ? Number(returnReason) : null }
            : {}),
        }
        try {
          const result = isUnloading
            ? await inventoryService.addVehicleUnloadingLine(id, payload)
            : await inventoryService.addVehicleLoadingLine(id, payload)
          const lineId = resultId(result) || `${batch.id}-${Date.now()}`
          addedLines.push({
            id: lineId,
            productId: selectedProduct.id,
            productName: selectedProduct.name,
            productSku: selectedProduct.sku,
            sourceBatchNo: batch.batchNo,
            qtySmallest: drawQty,
            unitCostSmallest: getUnitCost(batch),
            mrp: getMrp(batch),
            unloadingType,
            returnReason: unloadingType === 2 ? Number(returnReason) : null,
          })
          remaining = isUnloading
            ? remaining - drawQty
            : normalizeVehicleMovementQuantity(remaining - drawQty)
        } catch (batchError) {
          anyFailed = true
          toast.error(
            `${batch.batchNo || 'A batch'}: ${batchError.message || 'failed to add.'}`,
            { duration: 8000 }
          )
        }
      }

      if (addedLines.length) {
        setLines((current) => [...current, ...addedLines])
        setHydrateLinesFromServer(false)
        invalidateMovementQueries(id)
      }

      if (addedLines.length && !anyFailed && remaining <= 0) {
        toast.success(
          addedLines.length > 1
            ? `Added across ${addedLines.length} batches.`
            : isUnloading
              ? 'Unloading line added.'
              : 'Stock line added.'
        )
      } else if (addedLines.length && remaining > 0) {
        toast.warning(
          `Only ${formatNumber(requestedQty - remaining)} of ${formatNumber(requestedQty)} could be added — refresh and try the rest again.`
        )
      } else if (!addedLines.length) {
        toast.error(`Unable to add ${kind.toLowerCase()} line.`)
      }

      setSelectedBatchId('')
      setQty('')
      setReturnReason('')
      setUnloadingType(1)
      setBatchRefreshToken((token) => token + 1)
    } catch (error) {
      toast.error(error.message || `Unable to add ${kind.toLowerCase()} line.`)
    } finally {
      setIsAddingLine(false)
    }
  }

  async function handleBulkAddRemaining() {
    if (!selectedRemainingIds.size) return toast.error('Select at least one item to unload.')

    setIsBulkAdding(true)
    let succeeded = 0
    let failed = 0
    try {
      const id = await ensureDraft()
      const itemsToAdd = remainingVehicleItems.filter((item) => selectedRemainingIds.has(item.id))
      const newLines = []

      for (const batch of itemsToAdd) {
        // Sellable, not full available — a batch that's partly reserved for a pending sales order
        // must not have that reserved portion swept up in a bulk unload. The override (if the user
        // edited it) is the ACTUAL physical qty found on the vehicle; a reason is required whenever
        // it differs from the expected sellable qty — see AddVehicleUnloadingLineCommandHandler.
        const expectedQty = getQtyFree(batch)
        const override = remainingQtyOverrides[batch.id]
        const requestedQty = override?.qty !== undefined && override.qty !== '' ? Number(override.qty) : expectedQty
        if (requestedQty <= 0) continue
        const qtyOverrideReason = override?.reason?.trim() || null
        if (requestedQty !== expectedQty && !qtyOverrideReason) {
          toast.error(`Enter a reason for ${batch.productName} — physical qty differs from system qty.`)
          failed += 1
          continue
        }

        try {
          const payload = {
            productId: batch.productId,
            productSku: batch.productSku,
            sourceBatchId: batch.id,
            qtySmallest: requestedQty,
            unloadingType: 1,
            returnReason: null,
            qtyOverrideReason,
          }
          const result = await inventoryService.addVehicleUnloadingLine(id, payload)
          const lineId = resultId(result) || `${batch.id}-${Date.now()}`
          newLines.push({
            id: lineId,
            productId: batch.productId,
            productName: batch.productName,
            productSku: batch.productSku,
            sourceBatchNo: batch.batchNo,
            qtySmallest: requestedQty,
            expectedQtySmallest: expectedQty,
            qtyOverrideReason,
            unitCostSmallest: getUnitCost(batch),
            mrp: getMrp(batch),
            unloadingType: 1,
            returnReason: null,
          })
          succeeded += 1
        } catch {
          failed += 1
        }
      }

      if (newLines.length) {
        setLines((current) => [...current, ...newLines])
        setHydrateLinesFromServer(false)
        invalidateMovementQueries(id)
      }
      setSelectedRemainingIds(new Set())
      setRemainingQtyOverrides({})
      setBatchRefreshToken((token) => token + 1)

      if (succeeded && !failed) {
        toast.success(`Added ${succeeded} line${succeeded === 1 ? '' : 's'} for unloading.`)
      } else if (succeeded && failed) {
        toast.warning(`Added ${succeeded} line${succeeded === 1 ? '' : 's'}, ${failed} failed — try those again.`)
      } else {
        toast.error('Unable to add the selected lines.')
      }
    } catch (error) {
      toast.error(error.message || 'Unable to unload selected items.')
    } finally {
      setIsBulkAdding(false)
    }
  }

  async function handleRemoveLine(lineId) {
    try {
      if (isUnloading) await inventoryService.removeVehicleUnloadingLine(draftId, lineId)
      else await inventoryService.removeVehicleLoadingLine(draftId, lineId)
      setLines((current) => current.filter((line) => line.id !== lineId))
      invalidateMovementQueries(draftId)
      toast.success('Stock line removed.')
      setBatchRefreshToken((token) => token + 1)
    } catch (error) {
      toast.error(error.message || 'Unable to remove stock line.')
    }
  }

  async function handleApply() {
    if (!draftId || !lines.length || !vehicleId) return
    const message = isUnloading
      ? 'Unload this stock to main inventory? This inventory movement cannot be undone.'
      : 'Load this stock to the vehicle? This inventory movement cannot be undone.'
    if (!window.confirm(message)) return
    try {
      if (isUnloading) await applyUnloading.mutateAsync(draftId)
      else await applyLoading.mutateAsync(draftId)
      navigate(basePath)
    } catch {
      /* Hook shows the error toast. */
    }
  }

  const applyPending = applyLoading.isPending || applyUnloading.isPending

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <header>
        <button
          type="button"
          className="button-secondary"
          onClick={() => navigate(basePath)}
          style={{ height: 34, marginBottom: 12 }}
        >
          <ArrowLeft size={15} /> Back to List
        </button>
        <p className="eyebrow">Inventory</p>
        <div style={{ alignItems: 'center', display: 'flex', gap: 12 }}>
          <h1 style={{ color: 'var(--color-text-primary)', fontSize: 24, fontWeight: 800 }}>
            {isEditingDraft ? 'Edit Draft Vehicle' : 'New Vehicle'} {kind}
          </h1>
        </div>
        <p style={{ color: 'var(--color-text-muted)', fontSize: 13, marginTop: 4 }}>
          {isUnloading
            ? 'Move selected vehicle batches back to main inventory.'
            : 'Move selected main inventory batches onto a vehicle.'}
        </p>
      </header>

      <div
        style={{
          alignItems: 'start',
          display: 'grid',
          gap: 16,
          gridTemplateColumns: 'minmax(0, 1fr) minmax(340px, 380px)',
        }}
      >
        <main style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <section className="panel" style={{ padding: 16 }}>
            <h2 style={{ color: 'var(--color-text-primary)', fontSize: 16, fontWeight: 800 }}>
              Header Details
            </h2>
            {isUnloading ? (
              <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
                <button
                  type="button"
                  className={unloadMode === 'loading' ? 'button-primary' : 'button-secondary'}
                  disabled={lines.length > 0 || Boolean(draftId)}
                  onClick={() => switchUnloadMode('loading')}
                  style={{ height: 32, flex: 1 }}
                >
                  From Applied Loading
                </button>
                <button
                  type="button"
                  className={unloadMode === 'general' ? 'button-primary' : 'button-secondary'}
                  disabled={lines.length > 0 || Boolean(draftId)}
                  onClick={() => switchUnloadMode('general')}
                  style={{ height: 32, flex: 1 }}
                  title="Unload everything currently on a vehicle, regardless of which loading put it there"
                >
                  General Unload (All Remaining Stock)
                </button>
              </div>
            ) : null}
            <div
              style={{
                display: 'grid',
                gap: 14,
                gridTemplateColumns: 'minmax(240px, 1fr) minmax(240px, 1fr)',
                marginTop: 14,
              }}
            >
              {isUnloading && unloadMode === 'loading' ? (
                <>
                  <label>
                    <span className="form-label">Applied Loading *</span>
                    <select
                      className="form-input"
                      value={vehicleLoadingId}
                      disabled={lines.length > 0 || Boolean(draftId)}
                      onChange={(event) => setVehicleLoadingId(event.target.value)}
                    >
                      <option value="">Select applied loading...</option>
                      {appliedLoadings.map((loading) => {
                        const loadingVehicle = vehicles.find(
                          (vehicle) => vehicle.id === loading.vehicleLocationId
                        )
                        return (
                          <option key={loading.id} value={loading.id}>
                            {loading.loadingNo} -{' '}
                            {loadingVehicle
                              ? vehicleLabel(loadingVehicle)
                              : loading.vehicleLocationId}
                          </option>
                        )
                      })}
                    </select>
                  </label>
                  <label>
                    <span className="form-label">Vehicle</span>
                    <input
                      className="form-input"
                      value={
                        selectedVehicle ? vehicleLabel(selectedVehicle) : 'Select loading first'
                      }
                      disabled
                      readOnly
                    />
                  </label>
                </>
              ) : isUnloading && unloadMode === 'general' ? (
                <label>
                  <span className="form-label">Vehicle *</span>
                  <select
                    className="form-input"
                    value={vehicleId}
                    disabled={
                      lines.length > 0 ||
                      Boolean(draftId) ||
                      isLoadingVehicles ||
                      isLoadingAllBatches
                    }
                    onChange={(event) => setVehicleId(event.target.value)}
                  >
                    <option value="">
                      {isLoadingAllBatches
                        ? 'Checking vehicle stock...'
                        : vehiclesWithStock.length
                          ? 'Select vehicle...'
                          : 'No vehicles have stock to unload'}
                    </option>
                    {vehiclesWithStock.map((vehicle) => (
                      <option key={vehicle.id} value={vehicle.id}>
                        {vehicleLabel(vehicle)}
                      </option>
                    ))}
                  </select>
                </label>
              ) : !isUnloading ? (
                <label>
                  <span className="form-label">Vehicle *</span>
                  <select
                    className="form-input"
                    value={vehicleId}
                    disabled={lines.length > 0 || isLoadingVehicles}
                    onChange={(event) => {
                      setVehicleId(event.target.value)
                      setSelectedProductId('')
                      setSelectedBatchId('')
                    }}
                  >
                    <option value="">Select vehicle...</option>
                    {vehicles.map((vehicle) => (
                      <option
                        key={vehicle.id}
                        value={vehicle.id}
                        disabled={vehicle.isLocked}
                        title={
                          vehicle.isLocked
                            ? `Locked — still has loading ${vehicle.activeLoadingNo} on it. Unload it first.`
                            : undefined
                        }
                      >
                        {vehicle.isLocked ? '🔒 ' : ''}
                        {vehicleLabel(vehicle)}
                        {vehicle.isLocked ? ` (locked — unload ${vehicle.activeLoadingNo} first)` : ''}
                      </option>
                    ))}
                  </select>
                  {selectedVehicle?.isLocked ? (
                    <p className="mt-1.5 flex items-center gap-1.5 text-xs font-medium text-amber-400">
                      <Lock size={14} aria-hidden="true" />
                      This vehicle is locked — loading {selectedVehicle.activeLoadingNo}
                      {selectedVehicle.activeLoadingDate
                        ? ` from ${formatDate(selectedVehicle.activeLoadingDate)}`
                        : ''}{' '}
                      hasn't been unloaded yet.
                    </p>
                  ) : null}
                </label>
              ) : null}
              {!isUnloading ? (
                <>
                  <label>
                    <span className="form-label">Delivery Run *</span>
                    <select
                      className="form-input"
                      value={deliveryRunId}
                      disabled={lines.length > 0 || Boolean(draftId)}
                      onChange={(event) => setDeliveryRunId(event.target.value)}
                    >
                      <option value="">Select delivery run...</option>
                      {deliveryRuns.map((run) => (
                        <option key={run.id} value={run.id}>
                          {run.code} - {run.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span className="form-label">Loading Date *</span>
                    <input
                      className="form-input"
                      type="date"
                      value={loadingDate}
                      disabled={lines.length > 0 || Boolean(draftId)}
                      onChange={(event) => setLoadingDate(event.target.value)}
                    />
                  </label>
                </>
              ) : (
                <>
                  <label>
                    <span className="form-label">Delivery Run</span>
                    <input
                      className="form-input"
                      value={unloadingDeliveryRunLabel}
                      disabled
                      readOnly
                    />
                  </label>
                  <label>
                    <span className="form-label">Unloading Date *</span>
                    <input
                      className="form-input"
                      type="date"
                      value={unloadingDate}
                      disabled={lines.length > 0 || Boolean(draftId)}
                      onChange={(event) => setUnloadingDate(event.target.value)}
                    />
                  </label>
                  <label>
                    <span className="form-label">Collector</span>
                    <select
                      className="form-input"
                      value={collectorId}
                      onChange={(event) => {
                        const value = event.target.value
                        setCollectorId(value)
                        if (draftId) setCollector.mutate(value || null)
                      }}
                    >
                      <option value="">Select collector...</option>
                      {collectors.map((collector) => (
                        <option key={collector.id} value={collector.id}>
                          {collector.name}
                        </option>
                      ))}
                    </select>
                  </label>
                </>
              )}
              <label>
                <span className="form-label">Notes</span>
                <input
                  className="form-input"
                  value={notes}
                  disabled={Boolean(draftId)}
                  onChange={(event) => setNotes(event.target.value)}
                  placeholder="Optional movement notes"
                />
              </label>
            </div>
          </section>

          {isUnloading ? (
            <section className="panel" style={{ padding: 16 }}>
              <div
                style={{
                  alignItems: 'center',
                  display: 'flex',
                  gap: 12,
                  justifyContent: 'space-between',
                }}
              >
                <div>
                  <h2 style={{ color: 'var(--color-text-primary)', fontSize: 16, fontWeight: 800 }}>
                    Remaining Items in Vehicle
                  </h2>
                  <p style={{ color: 'var(--color-text-muted)', fontSize: 12, marginTop: 3 }}>
                    {unloadMode === 'general'
                      ? 'Everything currently on this vehicle, from any loading. Select what to unload, or select all, instead of searching one by one.'
                      : 'Everything still loaded on this vehicle from this loading. Select what to unload, or select all, instead of searching one by one.'}
                  </p>
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    className="button-secondary"
                    onClick={refreshAllActiveBatches}
                    title="Refresh stock availability"
                    style={{ height: 32, whiteSpace: 'nowrap' }}
                  >
                    Refresh
                  </button>
                  {remainingVehicleItems.length ? (
                    <button
                      type="button"
                      className="button-secondary"
                      onClick={toggleSelectAllRemaining}
                      style={{ height: 32, whiteSpace: 'nowrap' }}
                    >
                      {allRemainingSelected ? 'Deselect All' : 'Select All'}
                    </button>
                  ) : null}
                </div>
              </div>

              <div className="overflow-x-auto" style={{ marginTop: 14 }}>
                <table className="data-table">
                  <thead>
                    <tr>
                      <th style={{ width: 36 }}></th>
                      <th>Product</th>
                      <th>Batch No</th>
                      <th className="text-right">Available Qty</th>
                      <th className="text-right">Reserved Qty</th>
                      <th className="text-right">Actual Qty</th>
                      <th>Reason (if different)</th>
                      <th className="text-right">Unit Cost</th>
                      <th className="text-right">MRP</th>
                    </tr>
                  </thead>
                  <tbody>
                    {!vehicleId ? (
                      <tr>
                        <td colSpan={9}>
                          {unloadMode === 'general'
                            ? 'Select a vehicle first.'
                            : 'Select an applied loading first.'}
                        </td>
                      </tr>
                    ) : isLoadingAllBatches ? (
                      <tr>
                        <td colSpan={9}>Loading vehicle stock...</td>
                      </tr>
                    ) : groupedRemainingItems.length ? (
                      groupedRemainingItems.map((item) => {
                        const groupIds = item._mergedBatchIds || [item.id]
                        const isChecked = groupIds.every((id) => selectedRemainingIds.has(id))
                        // Qty can only be overridden per real batch — a merged row stands for several
                        // batches at once, so editing it would be ambiguous about which batch gets what.
                        const canOverride = groupIds.length === 1
                        const expectedQty = getQtyFree(item)
                        const override = canOverride ? remainingQtyOverrides[item.id] : undefined
                        const actualQtyValue = override?.qty !== undefined ? override.qty : ''
                        const hasOverride =
                          canOverride &&
                          actualQtyValue !== '' &&
                          Number(actualQtyValue) !== expectedQty
                        return (
                        <tr
                          key={item.id}
                          style={{
                            boxShadow: isChecked ? 'inset 3px 0 var(--color-teal)' : 'none',
                          }}
                        >
                          <td>
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => toggleRemainingItem(item)}
                            />
                          </td>
                          <td>
                            <strong style={{ color: 'var(--color-text-primary)', display: 'block' }}>
                              {item.productName}
                            </strong>
                            <span className="product-sku-badge mono">{item.productSku}</span>
                            {item._mergedCount > 1 ? (
                              <button
                                type="button"
                                onClick={() => toggleRemainingGroup(item._mergedGroupKey)}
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
                                <ChevronRight size={11} /> {item._mergedCount} batches at this MRP —
                                show separately
                              </button>
                            ) : null}
                            {item._expandedGroupKey ? (
                              <button
                                type="button"
                                onClick={() => toggleRemainingGroup(item._expandedGroupKey)}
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
                                <ChevronDown size={11} /> 1 of {item._expandedGroupSize} batches at
                                this MRP — merge back
                              </button>
                            ) : null}
                          </td>
                          <td className="mono">{item.batchNo || '—'}</td>
                          <td className="mono text-right">
                            {formatNumber(getQtyAvailable(item))}
                            {unloadMode === 'loading' && loadingSalesReport[item.productId]?.qtySold > 0 ? (
                              <div
                                style={{
                                  color: 'var(--color-text-dim)',
                                  fontSize: 10,
                                  fontWeight: 400,
                                  marginTop: 2,
                                  whiteSpace: 'nowrap',
                                }}
                                title="Total sold from this product's batch(es) from this loading since it was applied — may be from a different batch of this product than the one in this row, if this loading created more than one."
                              >
                                {formatNumber(loadingSalesReport[item.productId].qtySold)} sold from
                                this loading so far
                              </div>
                            ) : null}
                          </td>
                          <td
                            className="mono text-right"
                            style={{
                              color: getQtyReserved(item) ? 'var(--color-amber)' : 'var(--color-text-muted)',
                            }}
                          >
                            {formatNumber(getQtyReserved(item))}
                          </td>
                          <td className="text-right">
                            {canOverride ? (
                              <input
                                className="form-input"
                                type="number"
                                step="0.0001"
                                placeholder={formatNumber(expectedQty)}
                                value={actualQtyValue}
                                onChange={(event) => {
                                  const value = event.target.value
                                  setRemainingQtyOverrides((current) => ({
                                    ...current,
                                    [item.id]: { ...current[item.id], qty: value },
                                  }))
                                }}
                                style={{ width: 90, textAlign: 'right' }}
                              />
                            ) : (
                              <span title="Expand this group to override an individual batch's qty">
                                {formatNumber(expectedQty)}
                              </span>
                            )}
                          </td>
                          <td>
                            {canOverride && hasOverride ? (
                              <input
                                className="form-input"
                                value={remainingQtyOverrides[item.id]?.reason || ''}
                                placeholder="Why does it differ?"
                                onChange={(event) => {
                                  const value = event.target.value
                                  setRemainingQtyOverrides((current) => ({
                                    ...current,
                                    [item.id]: { ...current[item.id], reason: value },
                                  }))
                                }}
                                style={{ minWidth: 140 }}
                              />
                            ) : null}
                          </td>
                          <td className="mono text-right">{formatLKR(getUnitCost(item))}</td>
                          <td className="mono text-right">{formatLKR(getMrp(item))}</td>
                        </tr>
                        )
                      })
                    ) : (
                      <tr>
                        <td colSpan={9}>
                          Nothing left in this vehicle for this loading — everything has already
                          been unloaded or added below.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              <p style={{ color: 'var(--color-text-dim)', fontSize: 11, marginTop: 8 }}>
                Bulk-adding unloads the sellable quantity (available minus reserved) so a batch
                reserved for a pending sales order isn't pulled off the vehicle.
              </p>

              {remainingVehicleItems.length ? (
                <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 12 }}>
                  <button
                    type="button"
                    className="button-primary"
                    disabled={!selectedRemainingIds.size || isBulkAdding}
                    onClick={handleBulkAddRemaining}
                    style={{ height: 38 }}
                  >
                    {isBulkAdding
                      ? 'Adding...'
                      : selectedRemainingIds.size
                        ? `Add ${selectedRemainingIds.size} Selected Line${selectedRemainingIds.size === 1 ? '' : 's'}`
                        : 'Add Selected Lines'}
                  </button>
                </div>
              ) : null}
            </section>
          ) : null}

          <section className="panel" style={{ padding: 16 }}>
            <div>
              <h2 style={{ color: 'var(--color-text-primary)', fontSize: 16, fontWeight: 800 }}>
                {isUnloading ? 'Add Unloading Line' : 'Add Stock Line'}
              </h2>
              <p style={{ color: 'var(--color-text-muted)', fontSize: 12, marginTop: 3 }}>
                Search a product, select an available batch, then enter the quantity.
              </p>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14, marginTop: 16 }}>
              <label>
                <span className="form-label">Product</span>
                <input
                  className="form-input"
                  value={productSearch}
                  disabled={isUnloading && !vehicleId}
                  onChange={(event) => {
                    setProductSearch(event.target.value)
                    setSelectedProductId('')
                    setSelectedBatchId('')
                  }}
                  placeholder={
                    isUnloading && !vehicleId
                      ? unloadMode === 'general'
                        ? 'Select a vehicle first'
                        : 'Select an applied loading first'
                      : 'Search SKU, barcode, or product name'
                  }
                />
              </label>
              {!selectedProduct && productSearch.trim() ? (
                <div
                  style={{
                    border: '1px solid var(--color-border)',
                    borderRadius: 8,
                    maxHeight: 210,
                    overflowY: 'auto',
                  }}
                >
                  {isLoadingProducts ? (
                    <div style={{ color: 'var(--color-text-muted)', padding: 14 }}>
                      Loading products...
                    </div>
                  ) : filteredProducts.length ? (
                    filteredProducts.map((product) => (
                      <button
                        key={product.id}
                        type="button"
                        onClick={() => setSelectedProductId(product.id)}
                        style={{
                          alignItems: 'center',
                          borderBottom: '1px solid var(--color-border)',
                          display: 'flex',
                          justifyContent: 'space-between',
                          padding: '10px 12px',
                          textAlign: 'left',
                          width: '100%',
                        }}
                      >
                        <span>
                          <strong style={{ color: 'var(--color-text-primary)', display: 'block' }}>
                            {product.name}
                          </strong>
                          <span
                            className="mono"
                            style={{ color: 'var(--color-teal)', fontSize: 11 }}
                          >
                            {product.sku}
                          </span>
                        </span>
                        <PackageSearch size={16} />
                      </button>
                    ))
                  ) : (
                    <div style={{ color: 'var(--color-text-muted)', padding: 14 }}>
                      No products found.
                    </div>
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
                      gap: 12,
                      padding: '10px 12px',
                    }}
                  >
                    <span className="product-sku-badge mono">{selectedProduct.sku}</span>
                    <strong style={{ color: 'var(--color-text-primary)', flex: 1 }}>
                      {selectedProduct.name}
                    </strong>
                    <button
                      type="button"
                      className="button-secondary"
                      onClick={() => {
                        setSelectedProductId('')
                        setProductSearch('')
                        setSelectedBatchId('')
                      }}
                      style={{ height: 30 }}
                    >
                      Change
                    </button>
                  </div>
                  <div
                    style={{
                      alignItems: 'center',
                      display: 'flex',
                      justifyContent: 'flex-end',
                      marginBottom: 8,
                    }}
                  >
                    <button
                      type="button"
                      className="button-secondary"
                      onClick={refreshBatches}
                      disabled={isLoadingBatches || isSoftRefreshingBatches}
                      title="Refresh stock availability"
                      style={{ height: 28, fontSize: 12 }}
                    >
                      Refresh
                    </button>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Batch No</th>
                          <th className="text-right">
                            {isUnloading ? 'Available Qty' : 'Physical Qty'}
                          </th>
                          <th className="text-right">Reserved Qty</th>
                          <th className="text-right">Free Qty</th>
                          <th className="text-right">Unit Cost</th>
                          <th className="text-right">MRP</th>
                          <th>Expiry</th>
                          <th className="text-right">Select</th>
                        </tr>
                      </thead>
                      <tbody>
                        {isLoadingBatches ? (
                          <tr>
                            <td colSpan={8}>Loading batches...</td>
                          </tr>
                        ) : groupedBatches.length ? (
                          groupedBatches.map((group) => (
                            <tr
                              key={group.id}
                              style={{
                                boxShadow:
                                  selectedBatchId === group.id
                                    ? 'inset 3px 0 var(--color-teal)'
                                    : 'none',
                              }}
                            >
                              <td className="mono" title={group.batchNos}>
                                {group.batchNo || '—'}
                              </td>
                              <td className="mono text-right">
                                {formatNumber(getQtyAvailable(group))}
                              </td>
                              <td
                                className="mono text-right"
                                style={{
                                  color: getQtyReserved(group)
                                    ? 'var(--color-amber)'
                                    : 'var(--color-text-muted)',
                                }}
                              >
                                {formatNumber(getQtyReserved(group))}
                              </td>
                              <td
                                className="mono text-right"
                                style={{ color: 'var(--color-teal)' }}
                              >
                                {formatNumber(getQtyFree(group))}
                              </td>
                              <td className="mono text-right">
                                {group.unitCostVaries ? 'Varies' : formatLKR(getUnitCost(group))}
                              </td>
                              <td className="mono text-right">{formatLKR(getMrp(group))}</td>
                              <td className="mono">{formatDate(group.expiryDate)}</td>
                              <td className="text-right">
                                <button
                                  type="button"
                                  className={
                                    selectedBatchId === group.id
                                      ? 'button-primary'
                                      : 'button-secondary'
                                  }
                                  onClick={() => setSelectedBatchId(group.id)}
                                  style={{ height: 30 }}
                                >
                                  Select
                                </button>
                              </td>
                            </tr>
                          ))
                        ) : (
                          <tr>
                            <td colSpan={8}>
                              No available {isUnloading ? 'vehicle' : 'main stock'} batches found.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </>
              ) : null}
              {selectedBatch ? (
                <div
                  style={{
                    borderTop: '1px solid var(--color-border)',
                    display: 'grid',
                    gap: 12,
                    gridTemplateColumns: isUnloading
                      ? '150px minmax(250px, 1fr) auto'
                      : '180px auto',
                    paddingTop: 14,
                  }}
                >
                  <label>
                    <span className="form-label">Quantity *</span>
                    <input
                      className="form-input mono text-right"
                      type="number"
                      min="0.0001"
                      step="0.0001"
                      max={getQtyFree(selectedBatch)}
                      value={qty}
                      onChange={(event) => setQty(event.target.value)}
                    />
                    <small className="mono" style={{ color: 'var(--color-text-muted)' }}>
                      Available: {formatNumber(getQtyAvailable(selectedBatch))} | Reserved:{' '}
                      {formatNumber(getQtyReserved(selectedBatch))} | Free:{' '}
                      {formatNumber(getQtyFree(selectedBatch))}
                    </small>
                  </label>
                  {isUnloading ? (
                    <div>
                      <span className="form-label">Unloading Type *</span>
                      <div style={{ display: 'grid', gap: 8, gridTemplateColumns: '1fr 1fr' }}>
                        <button
                          type="button"
                          className={unloadingType === 1 ? 'button-primary' : 'button-secondary'}
                          onClick={() => {
                            setUnloadingType(1)
                            setReturnReason('')
                          }}
                        >
                          ✓ Normal
                        </button>
                        <button
                          type="button"
                          className={unloadingType === 2 ? 'button-primary' : 'button-secondary'}
                          onClick={() => setUnloadingType(2)}
                        >
                          ⚠ Labelled
                        </button>
                      </div>
                      {unloadingType === 2 ? (
                        <select
                          className="form-input"
                          value={returnReason}
                          onChange={(event) => setReturnReason(event.target.value)}
                          style={{ marginTop: 8 }}
                        >
                          <option value="">Select return reason...</option>
                          <option value="3">Short Expiry</option>
                          <option value="4">Unwanted</option>
                        </select>
                      ) : null}
                    </div>
                  ) : null}
                  <button
                    type="button"
                    className="button-primary"
                    disabled={
                      !qty ||
                      Number(qty) <= 0 ||
                      isAddingLine ||
                      (isUnloading && unloadingType === 2 && !returnReason)
                    }
                    onClick={handleAddLine}
                    style={{ alignSelf: 'start', height: 38, marginTop: 20 }}
                  >
                    {isAddingLine ? 'Adding...' : 'Add Line'}
                  </button>
                </div>
              ) : null}
            </div>
          </section>

          <section className="panel" style={{ overflow: 'hidden', padding: 0 }}>
            <div
              style={{
                alignItems: 'center',
                borderBottom: '1px solid var(--color-border)',
                display: 'flex',
                flexWrap: 'wrap',
                gap: 12,
                justifyContent: 'space-between',
                padding: '14px 16px',
              }}
            >
              <div>
                <h2 style={{ color: 'var(--color-text-primary)', fontSize: 16, fontWeight: 800 }}>
                  {isUnloading ? 'Unloading Lines' : 'Stock Lines'}
                </h2>
                {lines.length ? (
                  <p style={{ color: 'var(--color-text-muted)', fontSize: 11, marginTop: 3 }}>
                    {filteredStockLines.length} of {lines.length} line{lines.length === 1 ? '' : 's'}
                    {groupedStockLines.length !== filteredStockLines.length
                      ? ` — shown as ${groupedStockLines.length} row${groupedStockLines.length === 1 ? '' : 's'} (same product + MRP merged)`
                      : ''}
                  </p>
                ) : null}
              </div>
              {lines.length ? (
                <div style={{ maxWidth: 420, position: 'relative', width: '100%' }}>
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
                    aria-label={`Search ${kind.toLowerCase()} stock lines`}
                    className="form-input"
                    type="text"
                    value={stockLineSearch}
                    onChange={(event) => setStockLineSearch(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Escape') setStockLineSearch('')
                    }}
                    placeholder="Search any stock line detail..."
                    style={{ height: 36, paddingLeft: 34, paddingRight: stockLineSearch ? 34 : 10 }}
                  />
                  {stockLineSearch ? (
                    <button
                      aria-label="Clear stock line search"
                      type="button"
                      onClick={() => setStockLineSearch('')}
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
            {lines.length ? (
              <div className="overflow-x-auto">
                <table className="data-table" style={{ minWidth: 950 }}>
                  <thead>
                    <tr>
                      <th>Product</th>
                      <th className="text-right">Qty</th>
                      <th className="text-right">Unit Cost</th>
                      <th className="text-right">Cat. Disc %</th>
                      <th className="text-right">Selling Price</th>
                      <th className="text-right">MRP</th>
                      <th className="text-right">Selling Value</th>
                      <th className="text-right">Remove</th>
                    </tr>
                  </thead>
                  <tbody>
                    {groupedStockLines.map((line) => {
                      const categoryDiscountPercent = resolveLineCategoryDiscount(line)
                      return (
                      <tr key={line.id}>
                        <td>
                          <strong style={{ color: 'var(--color-text-primary)', display: 'block' }}>
                            {resolveLineProductName(line)}
                          </strong>
                          <span className="product-sku-badge mono">{line.productSku}</span>
                          {line._mergedCount > 1 ? (
                            <button
                              type="button"
                              onClick={() => toggleStockLineGroup(line._mergedGroupKey)}
                              style={{
                                display: 'flex',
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
                              <ChevronRight size={11} /> {line._mergedCount} batches at this MRP —
                              show separately
                            </button>
                          ) : null}
                          {line._expandedGroupKey ? (
                            <button
                              type="button"
                              onClick={() => toggleStockLineGroup(line._expandedGroupKey)}
                              style={{
                                display: 'flex',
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
                              <ChevronDown size={11} /> 1 of {line._expandedGroupSize} batches at
                              this MRP — merge back
                            </button>
                          ) : null}
                          {isUnloading ? (
                            <span
                              className={`rounded-full border px-2 py-0.5 text-xs font-medium ${unloadingTypeLabel(line.unloadingType) === 'Labelled' ? 'border-amber-700/50 bg-amber-500/10 text-amber-400' : 'border-gray-700 bg-gray-800 text-gray-300'}`}
                              style={{ display: 'inline-flex', marginLeft: 6 }}
                              title={returnReasonLabel(line.returnReason)}
                            >
                              {unloadingTypeLabel(line.unloadingType).toUpperCase()}
                            </span>
                          ) : null}
                        </td>
                        <td className="mono text-right">
                          {formatNumber(line.qtySmallest)}
                          {line.qtyOverrideReason ? (
                            <div
                              style={{ color: 'var(--color-amber)', fontSize: 10, fontWeight: 700, marginTop: 2 }}
                              title={`System expected ${formatNumber(line.expectedQtySmallest)} — ${line.qtyOverrideReason}`}
                            >
                              expected {formatNumber(line.expectedQtySmallest)}
                            </div>
                          ) : null}
                        </td>
                        <td className="mono text-right">{formatLKR(line.unitCostSmallest)}</td>
                        <td
                          className="mono text-right"
                          style={{ color: categoryDiscountPercent ? 'var(--color-teal)' : 'var(--color-text-muted)' }}
                        >
                          {categoryDiscountPercent ? `${formatNumber(categoryDiscountPercent)}%` : '—'}
                        </td>
                        <td className="mono text-right">
                          {formatLKR(calculateVehicleSellingPrice(line.mrp, categoryDiscountPercent))}
                        </td>
                        <td className="mono text-right">{formatLKR(line.mrp)}</td>
                        <td className="mono text-right">
                          {formatLKR(
                            calculateVehicleSellingValue(
                              line.mrp,
                              line.qtySmallest,
                              categoryDiscountPercent
                            )
                          )}
                        </td>
                        <td className="text-right">
                          {line._mergedCount > 1 ? (
                            <span style={{ fontSize: 11, color: 'var(--color-text-dim)' }}>
                              Expand to remove
                            </span>
                          ) : (
                            <button
                              type="button"
                              className="button-secondary"
                              onClick={() => handleRemoveLine(line.id)}
                              style={{ height: 30 }}
                            >
                              <Trash2 size={14} />
                            </button>
                          )}
                        </td>
                      </tr>
                      )
                    })}
                    {!filteredStockLines.length ? (
                      <tr>
                        <td
                          colSpan={8}
                          style={{ color: 'var(--color-text-muted)', padding: 24, textAlign: 'center' }}
                        >
                          No stock lines match &ldquo;{stockLineSearch.trim()}&rdquo;.
                        </td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              </div>
            ) : (
              <div style={{ color: 'var(--color-text-muted)', padding: 30, textAlign: 'center' }}>
                No stock lines added yet.
              </div>
            )}
          </section>
        </main>

        <aside
          className="panel"
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 16,
            padding: 16,
            position: 'sticky',
            top: 16,
          }}
        >
          <div>
            <h2 style={{ color: 'var(--color-text-primary)', fontSize: 17, fontWeight: 800 }}>
              Summary
            </h2>
          </div>
          <SummaryRow
            label="Vehicle"
            value={selectedVehicle ? vehicleLabel(selectedVehicle) : 'Not selected'}
          />
          {!isUnloading ? (
            <>
              <SummaryRow
                label="Delivery Run"
                value={
                  selectedDeliveryRun
                    ? `${selectedDeliveryRun.code} - ${selectedDeliveryRun.name}`
                    : 'Not selected'
                }
              />
              <SummaryRow label="Loading Date" value={loadingDate || 'Not selected'} mono />
            </>
          ) : (
            <>
              <SummaryRow
                label="Applied Loading"
                value={
                  unloadMode === 'general'
                    ? 'General Unload'
                    : selectedVehicleLoading?.loadingNo || 'Not selected'
                }
                mono={Boolean(selectedVehicleLoading?.loadingNo) && unloadMode === 'loading'}
              />
              <SummaryRow label="Delivery Run" value={unloadingDeliveryRunLabel} />
              <SummaryRow label="Unloading Date" value={unloadingDate || 'Not selected'} mono />
            </>
          )}
          <SummaryRow label="Lines" value={lines.length} mono />
          {isUnloading ? (
            <>
              <SummaryRow label="Normal" value={normalCount} mono />
              <SummaryRow label="Labelled" value={labelledCount} mono />
            </>
          ) : (
            <SummaryRow label="Total Qty" value={formatNumber(totalQty)} mono />
          )}
          <SummaryRow
            label="Total Selling Value"
            value={formatLKR(totalSellingValue)}
            mono
          />
          <SummaryRow
            label="Total Unit Cost Value"
            value={formatLKR(totalUnitCostValue)}
            mono
          />
          <div
            style={{
              background: 'rgba(245, 158, 11, 0.1)',
              border: '1px solid rgba(245, 158, 11, 0.35)',
              borderRadius: 8,
              color: 'var(--color-amber)',
              fontSize: 12,
              lineHeight: 1.5,
              padding: 12,
            }}
          >
            {isUnloading
              ? 'Labelled items will be flagged in main inventory. All stock moves from vehicle to main.'
              : 'Stock will permanently move from main inventory to vehicle on apply. Cannot be undone.'}
          </div>
          <button
            type="button"
            className="button-primary"
            disabled={
              !vehicleId ||
              (!isUnloading && (!deliveryRunId || !loadingDate)) ||
              (isUnloading && unloadMode === 'loading' && !vehicleLoadingId) ||
              (isUnloading && !unloadingDate) ||
              !lines.length ||
              applyPending
            }
            onClick={handleApply}
            style={{ height: 42, marginTop: 'auto', width: '100%' }}
          >
            {applyPending
              ? 'Applying...'
              : isUnloading
                ? 'Unload to Main Inventory'
                : 'Load to Vehicle'}
          </button>
        </aside>
      </div>
    </div>
  )
}

function SummaryRow({ label, value, mono = false }) {
  return (
    <div
      style={{
        alignItems: 'center',
        borderTop: '1px solid var(--color-border)',
        display: 'flex',
        fontSize: 12,
        justifyContent: 'space-between',
        paddingTop: 12,
      }}
    >
      <span style={{ color: 'var(--color-text-muted)' }}>{label}</span>
      <span
        className={mono ? 'mono' : ''}
        style={{ color: 'var(--color-text-primary)', fontWeight: 700, textAlign: 'right' }}
      >
        {value}
      </span>
    </div>
  )
}
