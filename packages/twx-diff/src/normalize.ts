// Object XML normalised for comparing objects by content: line ends
// normalised, and the elements BAW rewrites on every save or export
// (lastModified, lastModifiedBy, localLastModification, versionId, and the
// generated guid and parameterMappingId of classic copies, which differ
// between two exports of an unchanged object) removed. A digest of it names
// the content in the result.

const VOLATILE = /<(lastModified|lastModifiedBy|localLastModification|versionId|guid|parameterMappingId)\b[^>]*?(?:\/>|>[^<]*<\/\1\s*>)/g;

export function normalizeObjectXml(xml: string): string {
  return xml.replace(/\r\n?/g, '\n').replace(VOLATILE, '');
}

/** A 64-bit FNV-1a digest of a text (two 32-bit halves), as 16 hex digits. Names content; not for security. */
export function digest(text: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0xcbf29ce4;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x01000197) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

/**
 * The normalised XML as a sorted list of its trimmed lines: equal when two
 * objects hold the same lines in another order. BAW writes the classic
 * `item` elements of a service in no fixed order, so two exports of an
 * unchanged service can differ in order only. Used for objects whose model
 * is compared in detail, where order that matters is compared already.
 */
export function unorderedContent(xml: string): string {
  return normalizeObjectXml(xml)
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '')
    .sort()
    .join('\n');
}
