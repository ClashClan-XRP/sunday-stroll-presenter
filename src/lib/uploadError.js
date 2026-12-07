// The upload button used to report every failure as a parse error. A full
// localStorage throws QuotaExceededError after the deck has already parsed.
// Errors created with friendlyError() already say what to do (wrong file type, Google sharing off),
// so they are shown as-is instead of "Could not parse PPTX".
export function friendlyError(message) {
  return Object.assign(new Error(message), { friendly: true })
}

export function uploadErrorMessage(err) {
  const message = String(err?.message || '')
  if (err?.friendly) return message
  const quota = err?.name === 'QuotaExceededError' || /quota/i.test(message)
  if (quota) {
    const lead = "Could not save the presentation: this browser's storage is full. Delete an old presentation from the archive and try again."
    return message ? `${lead} ${message}` : lead
  }
  return `Could not parse PPTX: ${message}`
}
