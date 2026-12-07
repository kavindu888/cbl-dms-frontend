/**
 * Converts a stored timestamp (or yyyy-MM-dd string) into a yyyy-MM-dd calendar date in Colombo time.
 */
export function toInputDate(value) {
  if (!value) return ''
  const text = String(value)
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text
  const date = new Date(text)
  if (Number.isNaN(date.getTime())) return ''
  // Stored timestamps are UTC instants for Colombo (UTC+5:30) midnight, so shift
  // back into Colombo local time before reading off the calendar date.
  const colomboMs = date.getTime() + 5.5 * 60 * 60 * 1000
  return new Date(colomboMs).toISOString().slice(0, 10)
}

/**
 * Loadings that can currently supply stock for a delivery run on a business date.
 *
 * The API list is already restricted to Applied (status 2) loadings, but an applied loading stays
 * status 2 after it is unloaded — unloading only sets `unloadedOn`. So "active" is
 * Applied AND not unloaded, mirroring the backend's GetActiveLoadingForVehicleAsync.
 */
export function filterActiveLoadingsForRun(loadings, deliveryRunId, invoiceDate) {
  return (loadings || []).filter(
    (loading) =>
      loading.deliveryRunId === deliveryRunId &&
      !loading.unloadedOn &&
      toInputDate(loading.loadingDate) === invoiceDate
  )
}
