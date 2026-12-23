import { readColor } from './css-colors';

/**
 * The game's markup in a console line (Epic 35 ADR-4): which tags are understood and how the
 * text between them looks. The line may come from anyone, so the result is only text with a
 * colour and three switches: no HTML, no escape codes and no link are made here, and the time
 * it takes grows with the line's length only, whatever the line holds.
 */

/** Text in one style. `color` is `#rrggbb`, or null for the line's own colour. */
export interface MarkupPiece {
  text: string;
  color: string | null;
  bold: boolean;
  italic: boolean;
  underline: boolean;
}

type Style = Omit<MarkupPiece, 'text'>;
const PLAIN: Style = { color: null, bold: false, italic: false, underline: false };

/** The tags that are understood, with their attributes. The rest of a line stays as it is. */
const TAGS: ReadonlyMap<string, readonly string[]> = new Map([
  // Only the colour is shown; the others are the game's, and the console has one font
  ['font', ['color', 'size', 'scale', 'opacity', 'weight', 'family', 'lineheight', 'align']],
  ['strong', []],
  ['b', []],
  ['i', []],
  ['em', []],
  ['a', ['href']],
  ['code', []],
  ['br', []],
]);

/** From `<` to the next `>`, with no `<` between: a search never goes past the next one. */
const TAG = /<([^<>]*)>/g;
const CLOSING_TAG = /^\/([a-z]+)\s*$/i;
const TAG_NAME = /^[a-z]+/i;
const ATTRIBUTE = /\s+([a-z]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+))/iy;
const END_OF_TAG = /\s*(\/?)$/y;

/** An open tag. */
interface OpenTag {
  /** Not understood, so it is shown, and so is its closing tag */
  isText: boolean;
  /** The colour from here on: a font's own, or the one around it */
  color: string | null;
  href: string;
}

/** What a tag holds after its name, or null when any part of it is not understood. */
function readAttributes(
  name: string,
  tag: string
): { attributes: Map<string, string>; isSelfClosing: boolean } | null {
  const allowed = TAGS.get(name) ?? [];
  const attributes = new Map<string, string>();
  let position = name.length;
  for (;;) {
    ATTRIBUTE.lastIndex = position;
    const match = ATTRIBUTE.exec(tag);
    if (!match) break;
    const attribute = match[1].toLowerCase();
    // Given twice, it is not clear which one counts
    if (!allowed.includes(attribute) || attributes.has(attribute)) return null;
    attributes.set(attribute, match[2] ?? match[3] ?? match[4]);
    position = ATTRIBUTE.lastIndex;
  }
  END_OF_TAG.lastIndex = position;
  const end = END_OF_TAG.exec(tag);
  // A "/" at the end of a value without quotes is part of that value
  return end ? { attributes, isSelfClosing: end[1] === '/' } : null;
}

/** The entities the game knows. Only for text that is no longer searched for tags. */
function decodeEntities(text: string): string {
  return text.replace(/&(lt|gt|nbsp);/g, (_, name) =>
    name === 'lt' ? '<' : name === 'gt' ? '>' : ' '
  );
}

/**
 * A link's address as it is shown: complete, and with everything but printable ASCII
 * percent-encoded, so that a space, an invisible character or a letter that only looks like
 * another cannot make it seem to be a different one. Symbols of control characters stay.
 */
function showAddress(href: string): string {
  return href
    .replace(/\p{Cs}/gu, '\ufffd')
    .replace(/[^\x21-\x7e\u2400-\u2421\ufffd]/gu, encodeURIComponent);
}

/**
 * Split a line into pieces of one style each.
 *
 * - Each kind of tag nests on its own: a closing tag ends the innermost open one of its name.
 * - What is still open at the end of the line ends there. A closing tag with nothing to close
 *   is left out: the game's help opens a tag on one line and closes it on a later one.
 * - A tag that is not understood completely stays as text, with its closing tag.
 * - A link's address follows its text, in no style, so that nothing can hide it.
 *
 * @param text One line, whose control characters are already replaced.
 */
export function readMarkup(text: string): MarkupPiece[] {
  const pieces: MarkupPiece[] = [];
  const openTags = new Map(Array.from(TAGS.keys(), (name): [string, OpenTag[]] => [name, []]));
  let style = PLAIN;

  const add = (added: string, look: Style = style) => {
    if (added === '') return;
    const last = pieces.at(-1);
    if (
      last?.color === look.color &&
      last.bold === look.bold &&
      last.italic === look.italic &&
      last.underline === look.underline
    ) {
      last.text += added;
    } else {
      pieces.push({ text: added, ...look });
    }
  };
  // How many tags that are understood are open, by name
  const depth = new Map<string, number>();
  const isOpen = (...names: string[]) => names.some((name) => (depth.get(name) ?? 0) > 0);
  const changeDepth = (name: string, change: number) => {
    depth.set(name, (depth.get(name) ?? 0) + change);
    style = {
      color: openTags.get('font')?.at(-1)?.color ?? null,
      bold: isOpen('strong', 'b'),
      italic: isOpen('i', 'em'),
      underline: isOpen('a'),
    };
  };
  const addAddress = (tag: OpenTag) => {
    if (!tag.isText) add(` (${showAddress(tag.href)})`, PLAIN);
  };

  const close = (name: string, tag: string) => {
    const closed = openTags.get(name)?.pop();
    if (closed?.isText) return add(tag);
    if (!closed) return;
    changeDepth(name, -1);
    if (name === 'a') addAddress(closed);
  };

  const open = (name: string, content: string, tag: string) => {
    const read = readAttributes(name, content);
    const attributes = read?.attributes;
    const color = attributes?.get('color');
    const ownColor = color === undefined ? undefined : readColor(color);
    const href = attributes?.get('href') ?? '';
    const isSelfClosing = read ? read.isSelfClosing : content.endsWith('/');
    if (name === 'br') return add(attributes ? ' ' : tag);

    const isText =
      !attributes || isSelfClosing || ownColor === null || (name === 'a' && href === '');
    if (isText) add(tag);
    if (isSelfClosing) return;
    openTags.get(name)?.push({ isText, color: ownColor ?? style.color, href });
    if (!isText) changeDepth(name, 1);
  };

  let position = 0;
  for (const match of text.matchAll(TAG)) {
    const [tag, content] = match;
    add(decodeEntities(text.slice(position, match.index)));
    position = match.index + tag.length;

    const closing = CLOSING_TAG.exec(content)?.[1].toLowerCase();
    const opening = TAG_NAME.exec(content)?.[0].toLowerCase();
    if (closing !== undefined && TAGS.has(closing)) close(closing, tag);
    else if (opening !== undefined && TAGS.has(opening)) open(opening, content, tag);
    else add(decodeEntities(tag));
  }
  add(decodeEntities(text.slice(position)));
  for (const tag of openTags.get('a')?.reverse() ?? []) addAddress(tag);
  return pieces;
}
