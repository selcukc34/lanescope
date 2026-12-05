// Limits of the panel. The panel does not import twx-kit (it would bundle
// the zip reader twice: the worker reads the archive); the test checks that
// these match twx-kit's limits.

/** Largest .twx downloaded or opened: twx-kit's DEFAULT_TWX_LIMITS.maxFileBytes. */
export const MAX_EXPORT_BYTES = 512 * 1024 * 1024;
