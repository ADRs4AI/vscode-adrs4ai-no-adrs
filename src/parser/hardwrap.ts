/**
 * Hard-wrap join helpers — hard-wrap robustness charter (Lapidary 5,
 * 2026-07-13 reframe of the 0420 brief: "the extension must be robust to
 * hard-wrapped input at render time... a filter that does a best-effort
 * translate for rendering", not just a weak recommendation against it —
 * Jérémie: "there's *never* a time where you want" a viewport's line-fold
 * baked into the substrate).
 *
 * Ported from scripts/unwrap-adrs/unwrap-adrs.mjs's join logic (17/17
 * self-tested, proven prior art — Lapidary: "lift it, don't reinvent it")
 * rather than reimplementing hyphen-aware soft-wrap joining from scratch.
 * Deliberately narrower than the script: the script normalizes an entire
 * markdown document (fences, blockquotes, tables, headings, HTML blocks —
 * a full line-classification state machine); this module only needs to
 * join the CONSTRAINED constructs that appear inside an already-isolated
 * QST section body (recommendation prose, option bullets) — so it ports
 * the join primitive and the list-item continuation detector, not the
 * full document-level machinery.
 */

/**
 * Join lines that were hard-wrapped back into one logical line, joining a
 * hyphenated word split across the wrap point without inserting a space
 * (`docs/example-` + `2026.md` → `docs/example-2026.md`, not
 * `docs/example- 2026.md`).
 */
export function joinSoftWrappedLines(lines: string[]): string {
  return lines.map(l => l.trim()).reduce((joined, line) => {
    if (joined === '') return line;
    if (/-$/.test(joined) && /^[A-Za-z0-9`]/.test(line)) return `${joined}${line}`;
    return `${joined} ${line}`;
  }, '');
}

function countLeadingSpaces(line: string): number {
  return line.match(/^ */)?.[0].length ?? 0;
}

const LIST_ITEM_RE = /^( {0,3})([-*+]|(?:0|[1-9]\d{0,8})[.)])(\s+)(.*)$/;

function matchListItem(line: string): RegExpMatchArray | null {
  return line.match(LIST_ITEM_RE);
}

/**
 * Is `line` a hard-wrapped continuation of a list item whose content
 * starts at `minIndent`, rather than a new list item, a heading, a
 * blockquote, a table row, or one of the QST/ANS/placeholder markers this
 * parser treats specially? Mirrors unwrap-adrs.mjs's
 * isListContinuationLine, minus the fence/HTML-block/link-ref-definition
 * checks (rawBody is already isolated to a QST section — those constructs
 * don't appear there in practice, and skipping them keeps this a direct,
 * auditable port rather than a speculative superset).
 */
function isListContinuationLine(line: string, minIndent: number): boolean {
  if (line.trim() === '') return false;
  if (countLeadingSpaces(line) < minIndent) return false;
  const trimmed = line.trim();
  if (matchListItem(line)) return false;
  // Splice 4 (2026-12-15, docs/inbox/...-splice-to-gleaner-...): matchListItem's
  // indent cap (0-3 spaces — CommonMark's paragraph-vs-indented-code-block
  // rule, not a nested-list-indent rule) means a 4+-space CHILD list item
  // — its marker column at or past the parent's own content column
  // (minIndent, already guaranteed by the check above) — fails
  // matchListItem and fell through to here, getting absorbed as flat
  // continuation prose instead of recursed into as its own nested item.
  // Any line this deep that itself looks like a list marker is a nested
  // child, never continuation text — matches matchListItem's own
  // unconditional "a `- `/`1. ` prefix at a valid indent IS a list item"
  // treatment, just extended past the 3-space cap.
  if (/^\s*(?:[-*+]|(?:0|[1-9]\d{0,8})[.)])\s+\S/.test(line)) return false;
  if (/^#{1,6}\s+/.test(trimmed)) return false;
  if (/^>/.test(trimmed)) return false;
  if (/^\|/.test(trimmed)) return false;
  if (/^\*\*(?:ANS|QST)\b/.test(trimmed)) return false;
  if (/^\[Fill this in\]$/.test(trimmed)) return false;
  return true;
}

/**
 * Unwrap hard-wrapped list items in a block of lines — a QST's rawBody/
 * rawBodyPost, typically the A/B/C option bullets (Lapidary's named
 * specimen: "wrapped option bullets" escaping their `<li>` and rendering
 * as bare paragraphs in the panel, since the webview's line-based markdown
 * renderer only recognizes a line as a list item if it itself starts with
 * a marker — a hard-wrapped continuation line doesn't). Lines that aren't
 * part of a list item are passed through untouched.
 */
export function unwrapListItems(lines: string[]): string[] {
  const output: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const match = matchListItem(lines[i]);
    if (!match) {
      output.push(lines[i]);
      i += 1;
      continue;
    }
    const [, indent, marker, spacing, content] = match;
    const minIndent = indent.length + marker.length + spacing.length;
    const block = [content];
    let j = i + 1;
    while (j < lines.length && isListContinuationLine(lines[j], minIndent)) {
      block.push(lines[j]);
      j += 1;
    }
    output.push(`${indent}${marker}${spacing}${joinSoftWrappedLines(block)}`);
    i = j;
  }
  return output;
}

/**
 * Unwrap hard-wrapped prose paragraphs — every non-blank line joins its
 * neighbors until a blank line, which is preserved as a genuine paragraph
 * break. Used for recommendation text: the legacy form is a single
 * paragraph (no blank lines, everything joins); the protocol form is
 * multi-paragraph (ADR-0019), and paragraph boundaries must survive.
 */
export function unwrapParagraphs(lines: string[]): string[] {
  const output: string[] = [];
  let buffer: string[] = [];
  const flush = () => {
    if (buffer.length > 0) {
      output.push(joinSoftWrappedLines(buffer));
      buffer = [];
    }
  };
  for (const line of lines) {
    if (line.trim() === '') {
      flush();
      output.push('');
      continue;
    }
    buffer.push(line);
  }
  flush();
  return output;
}

/**
 * Full-surface unwrap ("fully un-hard-wrap an ADR" — Jérémie, 2026-07-24,
 * system3 ADR-0049: recommendations were unwrapped but options, the ADR
 * context box, and other prose surfaces still rendered a terminal's
 * line-fold). Composes the two primitives with structure guards: list
 * items join per unwrapListItems; prose lines join per unwrapParagraphs;
 * headings, blockquotes, tables, thematic breaks stand alone; fenced code
 * is never touched (a wrap inside a fence is content, not folding).
 */
export function unwrapMarkdownish(lines: string[]): string[] {
  const listJoined = unwrapListItems(lines);
  const output: string[] = [];
  let buffer: string[] = [];
  let inFence = false;
  const flush = () => {
    if (buffer.length > 0) { output.push(joinSoftWrappedLines(buffer)); buffer = []; }
  };
  const STRUCTURAL_RE = /^(#{1,6}\s|>|\|)/;
  const THEMATIC_RE = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/;
  for (const line of listJoined) {
    const t = line.trim();
    if (/^(```|~~~)/.test(t)) { flush(); inFence = !inFence; output.push(line); continue; }
    if (inFence) { flush(); output.push(line); continue; }
    if (t === '') { flush(); output.push(''); continue; }
    if (matchListItem(line) || STRUCTURAL_RE.test(t) || THEMATIC_RE.test(t)) { flush(); output.push(line); continue; }
    buffer.push(line);
  }
  flush();
  return output;
}
