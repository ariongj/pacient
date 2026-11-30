/**
 * Ending a customer: the export job and closing. The export (one age-encrypted NDJSON file under
 * OFFBOARDING_EXPORT_DIR: a Patient/$everything bundle, FULL purpose, per patient whose primary
 * facility is the facility, plus documents metadata) is written by a background job that records
 * its runs as 'offboarding' (recordRun), records size and SHA-256 and never logs content; the same
 * job deletes files 30 days after their download. Round 3, builder C4.
 *
 * server.ts already starts and stops the worker; until it is written both do nothing.
 */
export function startOffboardingWorker(): void {}

export function stopOffboardingWorker(): void {}
