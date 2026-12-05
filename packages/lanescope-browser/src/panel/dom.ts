// Builds DOM nodes. Text is always a text node (never parsed as HTML): every
// name, path and line of XML comes from an export and is untrusted. ESLint
// forbids innerHTML, outerHTML, insertAdjacentHTML and document.write here.

export type Child = Node | string | null | undefined | false;
type Attrs = Record<string, string | number | boolean | undefined>;

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) {
    if (value === undefined || value === false) continue;
    el.setAttribute(name, value === true ? '' : String(value));
  }
  append(el, ...children);
  return el;
}

export function append(el: Element, ...children: Child[]): void {
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    el.append(typeof c === 'string' ? document.createTextNode(c) : c);
  }
}

/** Replaces the children of `el`. */
export function replace(el: Element, ...children: Child[]): void {
  el.replaceChildren();
  append(el, ...children);
}

/** Text and marked matches, alternating, starting with text (RawLineHit.parts): <mark> for the matches. */
export function marked(parts: readonly string[], className: string): HTMLElement {
  const span = h('span', { class: className });
  parts.forEach((p, i) => {
    if (p === '') return;
    append(span, i % 2 === 1 ? h('mark', {}, p) : p);
  });
  return span;
}
