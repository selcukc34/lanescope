// BAW stores documentation as a small HTML fragment
// ("<html><body>Validates the order…</body></html>"). The viewer shows text.

import { htmlToPlainText } from './plainText';

export { htmlToPlainText };

/**
 * The plain text of a BAW documentation or description field, or undefined
 * when it has none (BAW writes "<html><body></body></html>" for empty ones).
 * Line ends are LF: BAW writes a plain-text field's CR LF as "&#xD;" and a
 * line feed, which the reader decodes to CR LF.
 */
export function docText(html: string | undefined): string | undefined {
  if (html === undefined) return undefined;
  const text = htmlToPlainText(html).replace(/\r\n?/g, '\n').trim();
  return text.length > 0 ? text : undefined;
}
