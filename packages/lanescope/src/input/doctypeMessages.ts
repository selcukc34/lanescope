// Messages Lanescope shows when an XML document is rejected for its DOCTYPE
// (the check itself is twx-kit's DOCTYPE guard). They name Lanescope, so they
// stay here.

/** `first` and `N more`, for a list of names in a message. */
function listed(names: readonly string[]): { text: string; plural: boolean } {
  const rest = names.length - 1;
  return { text: rest > 0 ? `${names[0]} and ${rest} more` : names[0], plural: rest > 0 };
}

/**
 * The error shown when nothing could be opened and at least one document was
 * rejected for its DOCTYPE. `names` are object names or file paths, never content.
 */
export function doctypeOpenErrorMessage(names: readonly string[]): string {
  const { text, plural } = listed(names);
  return (
    `Lanescope could not open this file: ${text} ${plural ? 'contain' : 'contains'} a DOCTYPE declaration, ` +
    'which is rejected for security reasons (XML entity expansion). Export the process again without a DOCTYPE.'
  );
}

/**
 * The warning shown when the file opened but some documents were skipped for
 * their DOCTYPE. `noun` names what was skipped ("object", "XSD file").
 */
export function doctypeSkippedWarning(names: readonly string[], noun: string, consequence = ''): string {
  const n = names.length;
  const what = `${n} ${noun}${n === 1 ? ' was' : 's were'}`;
  return (
    `${what} skipped because ${n === 1 ? 'it contains' : 'they contain'} a DOCTYPE declaration ` +
    `(rejected for security reasons)${consequence}: ${names.join(', ')}.`
  );
}
