/**
 * Carry one change over to a text that has moved on: what `from` → `to` did
 * is done to `current`, and whatever else is different in `current` stays.
 * Rewind uses it to undo a single change without touching the later ones.
 */

/** Lines start..end of the old text replaced by `lines`. */
interface Hunk {
  start: number;
  end: number;
  lines: string[];
}

function hunksOf(a: string[], b: string[]): Hunk[] {
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const n = a.length - head - tail;
  const m = b.length - head - tail;
  // The longest run of lines the two middles share, in order.
  const same = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      same[i]![j] = a[head + i] === b[head + j] ? same[i + 1]![j + 1]! + 1 : Math.max(same[i + 1]![j]!, same[i]![j + 1]!);
    }
  }
  const hunks: Hunk[] = [];
  let open: Hunk | undefined;
  for (let i = 0, j = 0; i < n || j < m; ) {
    if (i < n && j < m && a[head + i] === b[head + j]) {
      open = undefined;
      i++;
      j++;
      continue;
    }
    if (!open) hunks.push((open = { start: head + i, end: head + i, lines: [] }));
    if (j >= m || (i < n && same[i + 1]![j]! >= same[i]![j + 1]!)) open.end = head + ++i;
    else open.lines.push(b[head + j++]!);
  }
  return hunks;
}

const LINK_LINE = /^\s*[-*+]\s*\[\[([^\]|#]+)/;
const keyOf = (line: string): string | undefined => LINK_LINE.exec(line)?.[1]?.trim();

/** The same change made to a list of links, entry by entry, wherever each entry now stands. */
function carryLinks(from: string[], to: string[], current: string[]): string[] {
  const keys = (lines: string[]) => new Set(lines.flatMap((line) => keyOf(line) ?? []));
  const [had, has, now] = [keys(from), keys(to), keys(current)];
  const left = current.filter((line) => {
    const key = keyOf(line);
    return key === undefined || !had.has(key) || has.has(key);
  });
  const back = to.filter((line) => {
    const key = keyOf(line);
    return key !== undefined && !had.has(key) && !now.has(key);
  });
  while (back.length && left.length && left.at(-1) === "") left.pop();
  return back.length ? [...left, ...back, ""] : left;
}

/** True when all a change did was add, remove or reword entries in a list of links. */
export function onlyLinks(from: string, to: string): boolean {
  const a = from.split("\n");
  return hunksOf(a, to.split("\n")).every((h) =>
    [...a.slice(h.start, h.end), ...h.lines].every((line) => !line.trim() || keyOf(line) !== undefined),
  );
}

/** `current` with the change `from` → `to` made to it, or undefined when the same lines were changed again since. */
export function carry(from: string, to: string, current: string): string | undefined {
  if (current === from) return to;
  const base = from.split("\n");
  const wanted = hunksOf(base, to.split("\n"));
  const since = hunksOf(base, current.split("\n"));
  const same = (x: Hunk, y: Hunk) => x.start === y.start && x.end === y.end && x.lines.join("\n") === y.lines.join("\n");
  // Already done by a later change: not done twice.
  const ours = wanted.filter((h) => !since.some((s) => same(h, s)));
  const clash = ours.some((h) => since.some((s) => h.start < s.end && s.start < h.end));
  if (clash) return onlyLinks(from, to) ? carryLinks(base, to.split("\n"), current.split("\n")).join("\n") : undefined;
  const out = [...base];
  // From the end, so the places of earlier ones hold. At one spot, what is put back comes before what was added later.
  const all = [...since.map((h) => ({ ...h, ours: 0 })), ...ours.map((h) => ({ ...h, ours: 1 }))];
  all.sort((x, y) => y.start - x.start || y.end - x.end || x.ours - y.ours);
  for (const h of all) out.splice(h.start, h.end - h.start, ...h.lines);
  return out.join("\n");
}
