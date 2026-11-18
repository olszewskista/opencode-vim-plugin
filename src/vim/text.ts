// Pure text helpers. All positions are JavaScript string indices into `text`.

export const isSpace = (ch: string | undefined) => ch === " " || ch === "\t" || ch === "\n" || ch === "\r"
const isWordChar = (ch: string) => /[\p{L}\p{N}_]/u.test(ch)

/** 0 = whitespace, 1 = keyword, 2 = punctuation. With `big`, everything non-blank is class 1. */
export function charClass(ch: string | undefined, big: boolean): number {
  if (ch === undefined || isSpace(ch)) return 0
  if (big) return 1
  return isWordChar(ch) ? 1 : 2
}

export function lineStart(text: string, i: number): number {
  if (i <= 0) return 0
  return text.lastIndexOf("\n", i - 1) + 1
}

export function lineEnd(text: string, i: number): number {
  const end = text.indexOf("\n", i)
  return end === -1 ? text.length : end
}

export function lineIndex(text: string, i: number): number {
  let count = 0
  for (let p = text.indexOf("\n"); p !== -1 && p < i; p = text.indexOf("\n", p + 1)) count++
  return count
}

export function lineCount(text: string): number {
  let count = 1
  for (let p = text.indexOf("\n"); p !== -1; p = text.indexOf("\n", p + 1)) count++
  return count
}

/** Start index of the zero-based line `n`, clamped to the last line. */
export function lineStartOf(text: string, n: number): number {
  let start = 0
  for (let k = 0; k < n; k++) {
    const next = text.indexOf("\n", start)
    if (next === -1) break
    start = next + 1
  }
  return start
}

export function firstNonBlank(text: string, i: number): number {
  let p = lineStart(text, i)
  const end = lineEnd(text, i)
  while (p < end && (text[p] === " " || text[p] === "\t")) p++
  return p
}

/** In normal mode the cursor sits on a character, never on the newline of a non-empty line. */
export function clampNormal(text: string, i: number): number {
  if (text.length === 0) return 0
  i = Math.max(0, Math.min(i, text.length))
  const start = lineStart(text, i)
  const end = lineEnd(text, i)
  if (i >= end && end > start) return end - 1
  return i
}

/** Moves `delta` lines up/down keeping `col` (Infinity means end of line). */
export function verticalMove(text: string, i: number, delta: number, col: number): number {
  const target = Math.max(0, Math.min(lineIndex(text, i) + delta, lineCount(text) - 1))
  const start = lineStartOf(text, target)
  const end = lineEnd(text, start)
  return Math.min(start + col, end)
}

export function wordForward(text: string, i: number, big: boolean): number {
  const n = text.length
  if (i >= n) return n
  const cls = charClass(text[i], big)
  if (cls !== 0) while (i < n && charClass(text[i], big) === cls) i++
  while (i < n && isSpace(text[i])) {
    // An empty line counts as a word.
    if (text[i] === "\n" && text[i + 1] === "\n") return i + 1
    i++
  }
  return i
}

export function wordEnd(text: string, i: number, big: boolean): number {
  const n = text.length
  i++
  while (i < n && isSpace(text[i])) i++
  if (i >= n) return Math.max(0, n - 1)
  const cls = charClass(text[i], big)
  while (i + 1 < n && charClass(text[i + 1], big) === cls) i++
  return i
}

export function wordBackward(text: string, i: number, big: boolean): number {
  i--
  while (i > 0 && isSpace(text[i])) {
    if (text[i] === "\n" && text[i - 1] === "\n") return i
    i--
  }
  if (i <= 0) return 0
  const cls = charClass(text[i], big)
  while (i > 0 && charClass(text[i - 1], big) === cls) i--
  return i
}

export function wordEndBackward(text: string, i: number, big: boolean): number {
  let j = i
  const cls = charClass(text[j], big)
  if (cls !== 0) while (j >= 0 && charClass(text[j], big) === cls) j--
  while (j >= 0 && isSpace(text[j])) {
    if (text[j] === "\n" && (j === 0 || text[j - 1] === "\n")) return j
    j--
  }
  return Math.max(0, j)
}

/** f/F/t/T within the current line. Returns undefined when the character is not found. */
export function findInLine(
  text: string,
  i: number,
  kind: "f" | "F" | "t" | "T",
  ch: string,
  count: number,
  repeat = false,
): number | undefined {
  const start = lineStart(text, i)
  const end = lineEnd(text, i)
  let p = i
  for (let k = 0; k < count; k++) {
    // A repeated t/T (via ; or a count) must step past the character it already stands next to.
    const skip = kind === "t" || kind === "T" ? (k > 0 || repeat ? 2 : 1) : 1
    if (kind === "f" || kind === "t") {
      const found = text.indexOf(ch, p + skip)
      if (found === -1 || found >= end) return undefined
      p = kind === "t" ? found - 1 : found
    } else {
      const from = p - skip
      if (from < start) return undefined
      const found = text.lastIndexOf(ch, from)
      if (found < start) return undefined
      p = kind === "T" ? found + 1 : found
    }
  }
  return p
}

const PAIRS: Record<string, string> = { "(": ")", "[": "]", "{": "}", ")": "(", "]": "[", "}": "{", "<": ">", ">": "<" }
const OPENERS = new Set(["(", "[", "{", "<"])

/** `%`: jump to the bracket matching the first bracket at or after the cursor on this line. */
export function matchPair(text: string, i: number): number | undefined {
  const end = lineEnd(text, i)
  let p = i
  while (p < end && !"()[]{}".includes(text[p]!)) p++
  if (p >= end) return undefined
  return findMatch(text, p)
}

function findMatch(text: string, p: number): number | undefined {
  const ch = text[p]!
  const other = PAIRS[ch]!
  const forward = OPENERS.has(ch)
  let depth = 0
  for (let q = p; forward ? q < text.length : q >= 0; q += forward ? 1 : -1) {
    if (text[q] === ch) depth++
    else if (text[q] === other && --depth === 0) return q
  }
  return undefined
}

export type Range = { start: number; end: number }

export function wordObject(text: string, i: number, around: boolean, big: boolean): Range | undefined {
  if (text.length === 0) return undefined
  const ls = lineStart(text, i)
  const le = lineEnd(text, i)
  if (ls === le) return undefined
  i = Math.min(i, le - 1)
  const cls = charClass(text[i], big)
  let start = i
  let end = i + 1
  while (start > ls && charClass(text[start - 1], big) === cls) start--
  while (end < le && charClass(text[end], big) === cls) end++
  if (!around) return { start, end }
  if (cls === 0) {
    // On whitespace: `aw` is the whitespace plus the following word.
    const next = charClass(text[end], big)
    while (end < le && charClass(text[end], big) === next && next !== 0) end++
    return { start, end }
  }
  const trailing = end
  while (end < le && (text[end] === " " || text[end] === "\t")) end++
  if (end === trailing) while (start > ls && (text[start - 1] === " " || text[start - 1] === "\t")) start--
  return { start, end }
}

export function quoteObject(text: string, i: number, quote: string, around: boolean): Range | undefined {
  const ls = lineStart(text, i)
  const le = lineEnd(text, i)
  const positions: number[] = []
  for (let p = ls; p < le; p++) if (text[p] === quote && text[p - 1] !== "\\") positions.push(p)
  for (let k = 0; k + 1 < positions.length; k += 2) {
    const open = positions[k]!
    const close = positions[k + 1]!
    if (i <= close) {
      if (i < open && k > 0) continue
      if (!around) return { start: open + 1, end: close }
      let end = close + 1
      while (end < le && (text[end] === " " || text[end] === "\t")) end++
      return { start: open, end }
    }
  }
  return undefined
}

export function bracketObject(text: string, i: number, open: string, around: boolean, count = 1): Range | undefined {
  const close = PAIRS[open]!
  let start: number | undefined
  let p = i
  // Standing on a bracket of this pair selects that pair first.
  if (text[i] === open) start = i
  else if (text[i] === close) start = findMatch(text, i)
  if (start !== undefined) {
    count--
    p = start - 1
  }
  while (count > 0) {
    let depth = 0
    for (; p >= 0; p--) {
      if (text[p] === close) depth++
      else if (text[p] === open) {
        if (depth === 0) break
        depth--
      }
    }
    if (p < 0) return undefined
    start = p
    p--
    count--
  }
  if (start === undefined) return undefined
  const end = findMatch(text, start)
  if (end === undefined) return undefined
  if (around) return { start, end: end + 1 }
  let innerStart = start + 1
  let innerEnd = end
  if (text[innerStart] === "\n") innerStart++
  const closeLine = lineStart(text, end)
  if (closeLine > innerStart && text.slice(closeLine, end).trim() === "") innerEnd = closeLine - 1
  if (innerEnd < innerStart) innerEnd = innerStart
  return { start: innerStart, end: innerEnd }
}

export function toggleCase(s: string): string {
  let out = ""
  for (const ch of s) {
    const up = ch.toUpperCase()
    out += ch === up ? ch.toLowerCase() : up
  }
  return out
}
