// A small, ordered XML element tree for the TWX readers, built with
// fast-xml-parser. TWX content is untrusted: documents with a DOCTYPE are
// rejected (no entity declarations, no external entities). Lookups use
// local names, so namespace prefixes (ns15:, p:) do not matter.
//
// References are decoded here, not by the parser: fast-xml-parser decodes
// numeric character references (&#xD;, &#13;) only with htmlEntities on,
// which also decodes HTML names XML does not have (&nbsp;). BAW writes a
// CR in script text, documentation and descriptions as &#xD;, so those
// stayed as written. decodeReferences decodes the five XML entities and
// numeric references in one pass, in text and attribute values (CDATA is
// left alone): &amp;#13; becomes the text "&#13;", never a CR.

import { XMLParser } from 'fast-xml-parser';
import type { TwxRawElement } from './model';
import { assertNoDoctype } from './xmlGuard';

/**
 * An element of the tree: local name, attributes by local name, own text and
 * children. The same shape as the raw model's TwxRawElement.
 */
export type XmlElement = TwxRawElement;

export class XmlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'XmlError';
  }
}

const parser = new XMLParser({
  preserveOrder: true,
  ignoreAttributes: false,
  attributeNamePrefix: '',
  parseAttributeValue: false,
  parseTagValue: false,
  trimValues: false,
  cdataPropName: '#cdata',
  // decodeReferences does it (see above).
  processEntities: false,
  htmlEntities: false,
  ignoreDeclaration: true,
  ignorePiTags: true,
});

type OrderedNode = Record<string, unknown>;

/** Parses a document and returns its root element. Throws DoctypeError (never parsed) or XmlError. */
export function parseXml(xml: string): XmlElement {
  assertNoDoctype(xml);
  let nodes: OrderedNode[];
  try {
    nodes = parser.parse(xml) as OrderedNode[];
  } catch (err) {
    // Parser messages can quote the document; keep only the first line.
    throw new XmlError(`Invalid XML: ${String((err as Error).message).split('\n')[0]}`);
  }
  const root = toElements(nodes)[0];
  if (!root) throw new XmlError('Invalid XML: no root element.');
  return root;
}

function toElements(nodes: OrderedNode[]): XmlElement[] {
  const out: XmlElement[] = [];
  for (const node of nodes) {
    const tag = Object.keys(node).find((k) => k !== ':@');
    if (tag === undefined || tag === '#text' || tag === '#cdata' || tag.startsWith('?') || tag.startsWith('!')) continue;
    const children = node[tag];
    const element: XmlElement = {
      name: localName(tag),
      attrs: attributes(node[':@']),
      children: [],
      text: '',
    };
    if (Array.isArray(children)) {
      const kids = children as OrderedNode[];
      element.text = kids.map(textOf).join('');
      element.children = toElements(kids);
    }
    out.push(element);
  }
  return out;
}

const REFERENCE = /&(?:(lt|gt|amp|quot|apos)|#([0-9]+)|#x([0-9a-fA-F]+));/g;
const XML_ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

/**
 * Decodes the five predefined XML entities and numeric character references
 * (&#13; &#xD; …) in one pass, so the result is never decoded again. A
 * reference to a code point XML does not allow (0, a surrogate, above
 * U+10FFFF) and any other name are left as written.
 */
export function decodeReferences(text: string): string {
  if (!text.includes('&')) return text;
  return text.replace(REFERENCE, (whole, name: string | undefined, dec: string | undefined, hex: string | undefined) => {
    if (name !== undefined) return XML_ENTITIES[name];
    const code = dec !== undefined ? parseInt(dec, 10) : parseInt(hex as string, 16);
    if (!Number.isFinite(code) || code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return whole;
    return String.fromCodePoint(code);
  });
}

function textOf(node: OrderedNode): string {
  if ('#text' in node) return decodeReferences(String(node['#text']));
  if ('#cdata' in node && Array.isArray(node['#cdata'])) {
    return (node['#cdata'] as OrderedNode[]).map((n) => String(n['#text'] ?? '')).join('');
  }
  return '';
}

function attributes(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (raw && typeof raw === 'object') {
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      if (key.startsWith('xmlns')) continue;
      out[localName(key)] = decodeReferences(String(value));
    }
  }
  return out;
}

export function localName(qname: string): string {
  const i = qname.indexOf(':');
  return i >= 0 ? qname.slice(i + 1) : qname;
}

/** Direct children with the given local name. */
export function children(parent: XmlElement | undefined, name: string): XmlElement[] {
  return parent ? parent.children.filter((c) => c.name === name) : [];
}

/** First direct child with the given local name. */
export function child(parent: XmlElement | undefined, name: string): XmlElement | undefined {
  return parent?.children.find((c) => c.name === name);
}

/** First element (the root itself included) with the given local name, depth first. */
export function first(root: XmlElement | undefined, name: string): XmlElement | undefined {
  if (!root) return undefined;
  if (root.name === name) return root;
  for (const c of root.children) {
    const hit = first(c, name);
    if (hit) return hit;
  }
  return undefined;
}

/** Every element (the root itself included) with the given local name, in document order. */
export function descendants(root: XmlElement | undefined, name: string): XmlElement[] {
  const out: XmlElement[] = [];
  const visit = (e: XmlElement) => {
    if (e.name === name) out.push(e);
    e.children.forEach(visit);
  };
  if (root) visit(root);
  return out;
}

/** Attribute value, undefined when missing or empty. */
export function attr(e: XmlElement | undefined, name: string): string | undefined {
  const v = e?.attrs[name];
  return v === undefined || v === '' ? undefined : v;
}

/** All text below an element (like DOM textContent). */
export function textContent(e: XmlElement): string {
  return e.text + e.children.map(textContent).join('');
}

/**
 * Stripped text of the first direct child of that name; undefined when there
 * is none, it is empty or marked isNull="true".
 */
export function childText(parent: XmlElement | undefined, name: string): string | undefined {
  const c = child(parent, name);
  if (!c || c.attrs.isNull === 'true') return undefined;
  const t = textContent(c).trim();
  return t.length > 0 ? t : undefined;
}
