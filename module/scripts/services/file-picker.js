/**
 * Foundry's FilePicker class, on v13 and before. In Foundry v13 the global FilePicker is deprecated in favor of
 * foundry.applications.api.FilePicker; this reads whichever the running Foundry has.
 *
 * @returns {typeof FilePicker}
 */
export function filePickerClass() {
  if (typeof foundry !== 'undefined' && foundry.applications?.api?.FilePicker) {
    return foundry.applications.api.FilePicker
  }
  return FilePicker
}
