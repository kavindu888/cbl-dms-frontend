import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { inventoryService } from '@/services/api/inventoryService'

const vehiclesKey = ['inventory', 'vehicles']
const loadingListKey = ['inventory', 'vehicle-loadings']
const unloadingListKey = ['inventory', 'vehicle-unloadings']
const loadingDetailKey = (id) => ['inventory', 'vehicle-loadings', id]
const unloadingDetailKey = (id) => ['inventory', 'vehicle-unloadings', id]

function errorMessage(error, fallback) {
  return error?.response?.data?.message ?? error?.message ?? fallback
}

function invalidateMovement(queryClient, listKey, detailKey, id) {
  queryClient.invalidateQueries({ queryKey: listKey })
  if (id) queryClient.invalidateQueries({ queryKey: detailKey(id) })
  queryClient.invalidateQueries({ queryKey: ['inventory', 'stock'] })
}

export function useVehicles(params = {}) {
  return useQuery({
    queryKey: [...vehiclesKey, params],
    queryFn: () => inventoryService.listVehicles(params),
  })
}

export function useVehicleLoadings(params = {}) {
  return useQuery({
    queryKey: [...loadingListKey, params],
    queryFn: () => inventoryService.listVehicleLoadings(params),
  })
}

export function useVehicleLoading(id) {
  return useQuery({
    queryKey: loadingDetailKey(id),
    queryFn: () => inventoryService.getVehicleLoading(id),
    enabled: Boolean(id),
  })
}

export function useCreateVehicleLoading() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: inventoryService.createVehicleLoading,
    onSuccess: () => {
      toast.success('Vehicle loading draft saved.')
      queryClient.invalidateQueries({ queryKey: loadingListKey })
    },
    onError: (error) => toast.error(errorMessage(error, 'Unable to create vehicle loading.')),
  })
}

export function useAddVehicleLoadingLine(id) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (payload) => inventoryService.addVehicleLoadingLine(id, payload),
    onSuccess: () => {
      toast.success('Stock line added.')
      invalidateMovement(queryClient, loadingListKey, loadingDetailKey, id)
    },
    onError: (error) => toast.error(errorMessage(error, 'Unable to add stock line.')),
  })
}

export function useRemoveVehicleLoadingLine(id) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (lineId) => inventoryService.removeVehicleLoadingLine(id, lineId),
    onSuccess: () => {
      toast.success('Stock line removed.')
      invalidateMovement(queryClient, loadingListKey, loadingDetailKey, id)
    },
    onError: (error) => toast.error(errorMessage(error, 'Unable to remove stock line.')),
  })
}

export function useApplyVehicleLoading() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: inventoryService.applyVehicleLoading,
    onSuccess: (_, id) => {
      toast.success('Stock loaded to vehicle.')
      invalidateMovement(queryClient, loadingListKey, loadingDetailKey, id)
    },
    onError: (error) => toast.error(errorMessage(error, 'Unable to apply vehicle loading.')),
  })
}

export function useAutoRepairVehicleLoadingLines(id) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => inventoryService.autoRepairVehicleLoadingLines(id),
    onSuccess: (result) => {
      const repaired = result?.linesRepaired ?? 0
      const failed = result?.failedLines?.length ?? 0
      if (repaired > 0 && failed === 0) {
        toast.success(`Repaired ${repaired} line${repaired === 1 ? '' : 's'} — moved to batches with real stock.`)
      } else if (repaired > 0 && failed > 0) {
        toast.warning(
          `Repaired ${repaired} line${repaired === 1 ? '' : 's'}, but ${failed} still can't be covered — not enough stock at Main.`
        )
      } else if (failed > 0) {
        toast.error(`Couldn't repair ${failed} line${failed === 1 ? '' : 's'} — not enough stock at Main.`)
      } else {
        toast.success('All lines already have valid stock — nothing to repair.')
      }
      invalidateMovement(queryClient, loadingListKey, loadingDetailKey, id)
    },
    onError: (error) => toast.error(errorMessage(error, 'Unable to auto-repair this loading.')),
  })
}

// For a loading that stayed "Applied" but whose vehicle-side stock was already drained by a real,
// completed unload — re-credits the vehicle from Main for every line, without a new loading.
export function useRestoreVehicleLoadingStock(id) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => inventoryService.restoreVehicleLoadingStock(id),
    // Full detail (what restored, what was skipped and why, which products were duplicated) is
    // shown in a persistent panel on the page from this mutation's own `.data` — not just a toast,
    // since a toast disappears before anyone can read a multi-line result.
    onSuccess: (result) => {
      const restored = result?.linesRestored ?? 0
      const skipped = result?.linesSkipped ?? 0
      if (skipped === 0) {
        toast.success(`Restored ${restored} line${restored === 1 ? '' : 's'} back onto the vehicle. See the result below.`)
      } else {
        toast.warning(`${skipped} line${skipped === 1 ? '' : 's'} couldn't be restored. See the result below.`)
      }
      invalidateMovement(queryClient, loadingListKey, loadingDetailKey, id)
    },
    onError: (error) => toast.error(errorMessage(error, 'Unable to restore vehicle loading stock.')),
  })
}

export function useCancelVehicleLoading() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, reason }) => inventoryService.cancelVehicleLoading(id, { reason }),
    onSuccess: (_, variables) => {
      toast.success('Vehicle loading cancelled.')
      invalidateMovement(queryClient, loadingListKey, loadingDetailKey, variables?.id)
    },
    onError: (error) => toast.error(errorMessage(error, 'Unable to cancel vehicle loading.')),
  })
}

export function useAdminAddAppliedLoadingLine(id) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (payload) => inventoryService.adminAddAppliedLoadingLine(id, payload),
    onSuccess: () => {
      toast.success('Line added and stock moved to the vehicle.')
      invalidateMovement(queryClient, loadingListKey, loadingDetailKey, id)
    },
    onError: (error) => toast.error(errorMessage(error, 'Unable to add this line.')),
  })
}

export function useAdminRemoveAppliedLoadingLine(id) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (lineId) => inventoryService.adminRemoveAppliedLoadingLine(id, lineId),
    onSuccess: () => {
      toast.success('Line removed and stock reversed.')
      invalidateMovement(queryClient, loadingListKey, loadingDetailKey, id)
    },
    onError: (error) => toast.error(errorMessage(error, 'Unable to remove this line.')),
  })
}

export function useAdminUpdateAppliedLoadingLineQty(id) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ lineId, qtySmallest }) =>
      inventoryService.adminUpdateAppliedLoadingLineQty(id, lineId, qtySmallest),
    onSuccess: () => {
      toast.success('Line quantity updated.')
      invalidateMovement(queryClient, loadingListKey, loadingDetailKey, id)
    },
    onError: (error) => toast.error(errorMessage(error, 'Unable to update this line.')),
  })
}

export function useVehicleUnloadings(params = {}) {
  return useQuery({
    queryKey: [...unloadingListKey, params],
    queryFn: () => inventoryService.listVehicleUnloadings(params),
  })
}

export function useVehicleUnloading(id) {
  return useQuery({
    queryKey: unloadingDetailKey(id),
    queryFn: () => inventoryService.getVehicleUnloading(id),
    enabled: Boolean(id),
  })
}

export function useCreateVehicleUnloading() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: inventoryService.createVehicleUnloading,
    onSuccess: () => {
      toast.success('Vehicle unloading draft saved.')
      queryClient.invalidateQueries({ queryKey: unloadingListKey })
    },
    onError: (error) => toast.error(errorMessage(error, 'Unable to create vehicle unloading.')),
  })
}

export function useAddVehicleUnloadingLine(id) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (payload) => inventoryService.addVehicleUnloadingLine(id, payload),
    onSuccess: () => {
      toast.success('Unloading line added.')
      invalidateMovement(queryClient, unloadingListKey, unloadingDetailKey, id)
    },
    onError: (error) => toast.error(errorMessage(error, 'Unable to add unloading line.')),
  })
}

export function useRemoveVehicleUnloadingLine(id) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (lineId) => inventoryService.removeVehicleUnloadingLine(id, lineId),
    onSuccess: () => {
      toast.success('Unloading line removed.')
      invalidateMovement(queryClient, unloadingListKey, unloadingDetailKey, id)
    },
    onError: (error) => toast.error(errorMessage(error, 'Unable to remove unloading line.')),
  })
}

export function useApplyVehicleUnloading() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: inventoryService.applyVehicleUnloading,
    onSuccess: (_, id) => {
      toast.success('Stock unloaded to main inventory.')
      invalidateMovement(queryClient, unloadingListKey, unloadingDetailKey, id)
    },
    onError: (error) => toast.error(errorMessage(error, 'Unable to apply vehicle unloading.')),
  })
}

export function useCancelVehicleUnloading() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, reason }) => inventoryService.cancelVehicleUnloading(id, { reason }),
    onSuccess: (_, variables) => {
      toast.success('Vehicle unloading cancelled.')
      invalidateMovement(queryClient, unloadingListKey, unloadingDetailKey, variables?.id)
    },
    onError: (error) => toast.error(errorMessage(error, 'Unable to cancel vehicle unloading.')),
  })
}

export function useSetVehicleUnloadingCollector(id) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (collectorId) => inventoryService.setVehicleUnloadingCollector(id, collectorId),
    onSuccess: () => {
      toast.success('Collector updated.')
      invalidateMovement(queryClient, unloadingListKey, unloadingDetailKey, id)
    },
    onError: (error) => toast.error(errorMessage(error, 'Unable to set collector.')),
  })
}

export function useAdminRemoveAppliedUnloadingLine(id) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (lineId) => inventoryService.adminRemoveAppliedUnloadingLine(id, lineId),
    onSuccess: () => {
      toast.success('Line removed and stock reversed.')
      invalidateMovement(queryClient, unloadingListKey, unloadingDetailKey, id)
    },
    onError: (error) => toast.error(errorMessage(error, 'Unable to remove this line.')),
  })
}

export function useAdminUpdateAppliedUnloadingLineQty(id) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ lineId, qtySmallest }) =>
      inventoryService.adminUpdateAppliedUnloadingLineQty(id, lineId, qtySmallest),
    onSuccess: () => {
      toast.success('Line quantity updated.')
      invalidateMovement(queryClient, unloadingListKey, unloadingDetailKey, id)
    },
    onError: (error) => toast.error(errorMessage(error, 'Unable to update this line.')),
  })
}

export function useCheckVehicleUnloadingStock(id) {
  return useMutation({
    mutationFn: () => inventoryService.checkVehicleUnloadingStock(id),
    onError: (error) => toast.error(errorMessage(error, 'Unable to check stock for this draft.')),
  })
}

export function useAutoFixVehicleUnloadingDraft(id) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => inventoryService.autoFixVehicleUnloadingDraft(id),
    onSuccess: () => {
      toast.success('Draft lines checked and fixed against current vehicle stock.')
      invalidateMovement(queryClient, unloadingListKey, unloadingDetailKey, id)
    },
    onError: (error) => toast.error(errorMessage(error, 'Unable to auto-fix this draft.')),
  })
}
