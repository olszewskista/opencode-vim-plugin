import {
  bracketObject,
  charClass,
  clampNormal,
  findInLine,
  firstNonBlank,
  lineCount,
  lineEnd,
  lineIndex,
  lineStart,
  lineStartOf,
  matchPair,
  quoteObject,
  type Range,
  toggleCase,
  verticalMove,
  wordBackward,
  wordEnd,
  wordEndBackward,
  wordForward,
  wordObject,
} from "./text"

export type Mode = "normal" | "insert" | "visual" | "visual-line"

export interface Snapshot {
  readonly text: string
  readonly cursor: number
}

/** The editor the engine drives. Positions are JavaScript string indices. */
export interface Host {
  read(): Snapshot
  /** Replaces the text (the host applies only the changed span) and places the cursor. */
  write(next: Snapshot): void
  setCursor(index: number): void
  /** Highlights [start, end) for visual mode, or clears the highlight. */
  select(range: Range | undefined): void
  modeChanged(mode: Mode): void
  /**
   * Scrolls the view around the editor (not the text) `count` times. Returns false when nothing can scroll,
   * so the key goes to the host app instead.
   */
  scroll?(direction: Scroll, count: number): boolean
  /** Starts a search of the view around the editor (`/`). Returns false when there is nothing to search; the key is swallowed either way. */
  search?(): boolean
  clipboardWrite?(text: string): void
  clipboardRead?(): string | undefined
}

export interface EngineOptions {
  /** Mirror the unnamed register to the system clipboard, like Vim's `clipboard=unnamedplus`. */
  readonly systemClipboard?: boolean
}

/**
 * Keys are tokens: a single printable character, or one of
 * <esc> <CR> <bs> <del> <left> <right> <up> <down> <home> <end> <C-r>,
 * or a scroll key: <C-e> <C-y> <C-d> <C-u> <C-f> <C-b>.
 */
export type Token = string

/** Vim's viewport scrolls: `ctrl+e`/`ctrl+y` by line, `ctrl+d`/`ctrl+u` by half page, `ctrl+f`/`ctrl+b` by page. */
export type Scroll = "line-down" | "line-up" | "half-page-down" | "half-page-up" | "page-down" | "page-up"

export const SCROLL_KEYS: Readonly<Record<string, Scroll>> = {
  "<C-e>": "line-down",
  "<C-y>": "line-up",
  "<C-d>": "half-page-down",
  "<C-u>": "half-page-up",
  "<C-f>": "page-down",
  "<C-b>": "page-up",
}

/** Scroll keys that also work in Insert mode; the rest keep their OpenCode meaning there. */
const INSERT_SCROLL_KEYS = new Set(["<C-d>", "<C-u>"])

type Motion = { readonly key: string; readonly arg?: string }
type TextObject = { readonly around: boolean; readonly obj: string }
type Operator = "d" | "c" | "y" | "g~" | "gu" | "gU"

type Command =
  | { readonly type: "motion"; readonly count?: number; readonly motion: Motion }
  | {
      readonly type: "operator"
      readonly count?: number
      readonly register?: string
      readonly op: Operator
      readonly target: { readonly line: true } | { readonly motion: Motion } | { readonly object: TextObject }
    }
  | { readonly type: "action"; readonly count?: number; readonly register?: string; readonly key: string; readonly arg?: string }
  | { readonly type: "object"; readonly count?: number; readonly object: TextObject }
  | { readonly type: "scroll"; readonly count?: number; readonly direction: Scroll }

/** Commands that act on the text; scrolls are handled before these run. */
type EditCommand = Exclude<Command, { type: "scroll" }>

type Register = { readonly text: string; readonly linewise: boolean }
type MotionResult = { readonly to: number; readonly kind: "exclusive" | "inclusive" | "linewise"; readonly vertical?: boolean }

const NEED = Symbol("need more keys")
const BAD = Symbol("invalid command")

const MOTION_KEYS = new Set([
  "h", "j", "k", "l", " ", "<bs>", "<left>", "<right>", "<up>", "<down>", "<home>", "<end>",
  "w", "W", "b", "B", "e", "E", "0", "^", "$", "_", "|", "G", "%", ";", ",", "{", "}",
  "f", "F", "t", "T",
])
const FIND_KEYS = new Set(["f", "F", "t", "T"])
const OBJECT_KEYS = new Set(["w", "W", '"', "'", "`", "(", ")", "b", "[", "]", "{", "}", "B", "<", ">"])
const NORMAL_ACTIONS = new Set([
  "x", "X", "<del>", "D", "C", "Y", "s", "S", "p", "P", "J", "~", "r", "u", "<C-r>", ".",
  "i", "a", "I", "A", "o", "O", "v", "V",
])
const VISUAL_ACTIONS = new Set([
  "<esc>", "v", "V", "o", "d", "x", "<del>", "X", "D", "c", "s", "C", "S", "R", "y", "Y",
  "p", "P", "J", "~", "u", "U", "r", "I", "A",
])
/** Normal-mode commands that modify text and are therefore repeatable with `.`. */
const REPEATABLE = new Set(["x", "X", "<del>", "D", "C", "s", "S", "p", "P", "J", "~", "r", "i", "a", "I", "A", "o", "O"])

class Reader {
  private index = 0
  constructor(private readonly tokens: readonly Token[]) {}
  peek(): Token {
    const token = this.tokens[this.index]
    if (token === undefined) throw NEED
    return token
  }
  next(): Token {
    const token = this.peek()
    this.index++
    return token
  }
  char(): string {
    const token = this.next()
    if (token.length !== 1 && [...token].length !== 1) throw BAD
    return token
  }
}

function readCount(reader: Reader): number | undefined {
  let digits = ""
  while (/^[1-9]$/.test(reader.peek()) || (digits && reader.peek() === "0")) digits += reader.next()
  return digits ? Number(digits) : undefined
}

function readRegister(reader: Reader): string | undefined {
  if (reader.peek() !== '"') return undefined
  reader.next()
  const name = reader.char()
  if (!/^[a-zA-Z0-9"+*_-]$/.test(name)) throw BAD
  return name
}

function readMotion(reader: Reader, key: Token): Motion {
  if (key === "g") {
    const next = reader.next()
    if (next === "g" || next === "e" || next === "E" || next === "_") return { key: `g${next}` }
    throw BAD
  }
  if (!MOTION_KEYS.has(key)) throw BAD
  if (FIND_KEYS.has(key)) return { key, arg: reader.char() }
  return { key }
}

function readObject(reader: Reader, key: Token): TextObject {
  const obj = reader.next()
  if (!OBJECT_KEYS.has(obj)) throw BAD
  return { around: key === "a", obj }
}

function multiply(a: number | undefined, b: number | undefined) {
  return a === undefined && b === undefined ? undefined : (a ?? 1) * (b ?? 1)
}

function parseScroll(key: Token, count: number | undefined, register: string | undefined): Command | undefined {
  const direction = SCROLL_KEYS[key]
  if (!direction) return undefined
  if (register !== undefined) throw BAD
  return { type: "scroll", count, direction }
}

function parseNormal(tokens: readonly Token[]): Command {
  const reader = new Reader(tokens)
  const register = readRegister(reader)
  const count = readCount(reader)
  const key = reader.next()
  const scroll = parseScroll(key, count, register)
  if (scroll) return scroll

  let op: Operator | undefined
  if (key === "d" || key === "c" || key === "y") op = key
  else if (key === "g") {
    const next = reader.peek()
    if (next === "~" || next === "u" || next === "U") {
      reader.next()
      op = `g${next}` as Operator
    } else {
      if (register !== undefined) throw BAD
      return { type: "motion", count, motion: readMotion(reader, key) }
    }
  }

  if (op) {
    const innerCount = readCount(reader)
    const total = multiply(count, innerCount)
    const target = reader.next()
    const lineKey = op.at(-1)!
    if (target === lineKey) return { type: "operator", count: total, register, op, target: { line: true } }
    if (op.length === 2 && target === "g") {
      // g~g~, gugu, gUgU
      if (reader.next() !== op[1]) throw BAD
      return { type: "operator", count: total, register, op, target: { line: true } }
    }
    if (target === "i" || target === "a") return { type: "operator", count: total, register, op, target: { object: readObject(reader, target) } }
    return { type: "operator", count: total, register, op, target: { motion: readMotion(reader, target) } }
  }

  if (NORMAL_ACTIONS.has(key)) return { type: "action", count, register, key, arg: key === "r" ? reader.char() : undefined }
  if (register !== undefined) throw BAD
  return { type: "motion", count, motion: readMotion(reader, key) }
}

function parseVisual(tokens: readonly Token[]): Command {
  const reader = new Reader(tokens)
  const register = readRegister(reader)
  const count = readCount(reader)
  const key = reader.next()
  const scroll = parseScroll(key, count, register)
  if (scroll) return scroll
  if (key === "i" || key === "a") return { type: "object", count, object: readObject(reader, key) }
  if (key === "g") {
    const next = reader.peek()
    if (next === "~" || next === "u" || next === "U") {
      reader.next()
      return { type: "action", count, register, key: next === "~" ? "~" : next }
    }
    return { type: "motion", count, motion: readMotion(reader, key) }
  }
  if (VISUAL_ACTIONS.has(key)) return { type: "action", count, register, key, arg: key === "r" ? reader.char() : undefined }
  return { type: "motion", count, motion: readMotion(reader, key) }
}

function parse(tokens: readonly Token[], visual: boolean): Command | typeof NEED | typeof BAD {
  try {
    return visual ? parseVisual(tokens) : parseNormal(tokens)
  } catch (error) {
    if (error === NEED || error === BAD) return error
    throw error
  }
}

const commonPrefix = (a: string, b: string) => {
  let i = 0
  while (i < a.length && i < b.length && a[i] === b[i]) i++
  return i
}

const commonSuffix = (a: string, b: string, prefix: number) => {
  let i = 0
  while (i < a.length - prefix && i < b.length - prefix && a[a.length - 1 - i] === b[b.length - 1 - i]) i++
  return i
}

export class VimEngine {
  private currentMode: Mode = "insert"
  private pending: Token[] = []
  private readonly registers = new Map<string, Register>()
  private undoStack: Snapshot[] = []
  private redoStack: Snapshot[] = []
  /** Desired column for vertical motions; Infinity sticks to the end of line. */
  private wantColumn = 0
  private lastFind: { kind: "f" | "F" | "t" | "T"; char: string } | undefined
  private lastChange: { command: EditCommand; inserted?: string } | undefined
  private insertSession: { before: Snapshot; record: boolean } | undefined
  private anchor = 0
  private replaying = false

  constructor(
    private readonly host: Host,
    private readonly options: EngineOptions = {},
  ) {}

  get mode(): Mode {
    return this.currentMode
  }

  /** Pending keys of an incomplete command, for display. */
  get pendingKeys(): string {
    return this.pending.join("")
  }

  /** Forces a mode without recording anything, e.g. after the prompt was submitted. */
  reset(mode: "normal" | "insert", options: { clearHistory?: boolean } = {}) {
    this.pending = []
    this.insertSession = undefined
    if (options.clearHistory) {
      this.undoStack = []
      this.redoStack = []
    }
    this.host.select(undefined)
    const snapshot = this.host.read()
    if (mode === "normal") this.host.setCursor(clampNormal(snapshot.text, snapshot.cursor))
    else {
      // Typing in the initial insert session is undoable as one change.
      this.undoStack.push(snapshot)
      this.insertSession = { before: snapshot, record: false }
    }
    this.setMode(mode)
  }

  /** Drops a partially typed command, e.g. when a key passes through to OpenCode. */
  clearPending() {
    this.pending = []
  }

  /** Feeds one key. Returns true when the key was consumed and must not reach the host. */
  feed(token: Token): boolean {
    if (this.currentMode === "insert") {
      if (INSERT_SCROLL_KEYS.has(token)) return this.host.scroll?.(SCROLL_KEYS[token]!, 1) ?? false
      if (token !== "<esc>") return false
      this.leaveInsert()
      return true
    }

    if (this.pending.length === 0) {
      if (token === "<esc>" && this.currentMode === "normal") return false
      if (token === "<CR>") return false
      if (token === "/" && this.currentMode === "normal") {
        // Swallowed even when nothing can be searched, so Normal mode never types a `/`.
        this.host.search?.()
        return true
      }
      if ((token === "<up>" || token === "<down>") && this.currentMode === "normal") {
        // At the first/last line, let OpenCode browse prompt history.
        const { text, cursor } = this.host.read()
        const line = lineIndex(text, cursor)
        if (token === "<up>" ? line === 0 : line === lineCount(text) - 1) return false
      }
    }
    if (token === "<CR>") {
      this.pending = []
      return false
    }
    if (token === "<esc>" && this.pending.length > 0) {
      this.pending = []
      return true
    }

    this.pending.push(token)
    const visual = this.currentMode === "visual" || this.currentMode === "visual-line"
    const command = parse(this.pending, visual)
    if (command === NEED) return true
    this.pending = []
    if (command === BAD) return true
    // Scrolling moves the view, not the cursor, so the mode and any visual selection stay as they are.
    if (command.type === "scroll") return this.host.scroll?.(command.direction, command.count ?? 1) ?? false
    if (visual) this.executeVisual(command)
    else this.executeNormal(command)
    return true
  }

  // ---------------------------------------------------------------------------
  // Modes

  private setMode(mode: Mode) {
    if (this.currentMode === mode) return
    this.currentMode = mode
    this.host.modeChanged(mode)
  }

  private enterInsert(cursor: number, record: boolean, before: Snapshot) {
    this.host.setCursor(cursor)
    this.insertSession = { before, record }
    this.setMode("insert")
  }

  private leaveInsert() {
    const session = this.insertSession
    this.insertSession = undefined
    const now = this.host.read()
    if (session) {
      if (session.record && this.lastChange) {
        const prefix = commonPrefix(session.before.text, now.text)
        const suffix = commonSuffix(session.before.text, now.text, prefix)
        // Only the text typed during this insert, after the command's own edit.
        this.lastChange = { ...this.lastChange, inserted: now.text.slice(prefix, now.text.length - suffix) }
      }
      const top = this.undoStack.at(-1)
      if (top && top.text === now.text) this.undoStack.pop()
    }
    const start = lineStart(now.text, now.cursor)
    this.host.setCursor(clampNormal(now.text, now.cursor > start ? now.cursor - 1 : now.cursor))
    this.updateWantColumn()
    this.setMode("normal")
  }

  // ---------------------------------------------------------------------------
  // Undo and registers

  private beginChange(): Snapshot {
    const before = this.host.read()
    this.undoStack.push(before)
    if (this.undoStack.length > 200) this.undoStack.shift()
    this.redoStack = []
    return before
  }

  /** Drops the undo entry when a change turned out to be a no-op. */
  private endChange(before: Snapshot) {
    if (this.currentMode === "insert") return
    if (this.host.read().text === before.text && this.undoStack.at(-1) === before) this.undoStack.pop()
  }

  private undo(count: number) {
    for (let k = 0; k < count; k++) {
      const previous = this.undoStack.pop()
      if (!previous) return
      this.redoStack.push(this.host.read())
      this.host.write({ text: previous.text, cursor: clampNormal(previous.text, previous.cursor) })
    }
  }

  private redo(count: number) {
    for (let k = 0; k < count; k++) {
      const next = this.redoStack.pop()
      if (!next) return
      this.undoStack.push(this.host.read())
      this.host.write({ text: next.text, cursor: clampNormal(next.text, next.cursor) })
    }
  }

  private store(register: string | undefined, value: Register, yank: boolean) {
    if (register === "_") return
    if (register === "+" || register === "*") {
      this.host.clipboardWrite?.(value.text + (value.linewise ? "\n" : ""))
      return
    }
    if (register && /^[A-Z]$/.test(register)) {
      const name = register.toLowerCase()
      const existing = this.registers.get(name)
      value = existing ? { text: existing.text + (value.linewise || existing.linewise ? "\n" : "") + value.text, linewise: existing.linewise || value.linewise } : value
      this.registers.set(name, value)
    } else if (register && register !== '"') this.registers.set(register, value)
    this.registers.set('"', value)
    if (yank) this.registers.set("0", value)
    if (this.options.systemClipboard && !register) this.host.clipboardWrite?.(value.text + (value.linewise ? "\n" : ""))
  }

  private load(register: string | undefined): Register | undefined {
    const name = register?.toLowerCase()
    const fromClipboard = name === "+" || name === "*" || (this.options.systemClipboard && !name)
    if (fromClipboard) {
      const text = this.host.clipboardRead?.()
      if (text !== undefined && text !== "") {
        const unnamed = this.registers.get('"')
        if (unnamed && unnamed.text + (unnamed.linewise ? "\n" : "") === text) return unnamed
        return text.endsWith("\n") ? { text: text.slice(0, -1), linewise: true } : { text, linewise: false }
      }
      if (name === "+" || name === "*") return undefined
    }
    return this.registers.get(name ?? '"')
  }

  // ---------------------------------------------------------------------------
  // Motions

  private updateWantColumn() {
    const { text, cursor } = this.host.read()
    this.wantColumn = cursor - lineStart(text, cursor)
  }

  private motion(snapshot: Snapshot, motion: Motion, count: number | undefined, forOperator: boolean): MotionResult | undefined {
    const { text, cursor: i } = snapshot
    const n = count ?? 1
    const ls = lineStart(text, i)
    const le = lineEnd(text, i)
    const repeat = (fn: (p: number) => number) => {
      let p = i
      for (let k = 0; k < n; k++) p = fn(p)
      return p
    }
    switch (motion.key) {
      case "h":
      case "<left>":
      case "<bs>":
        return { to: Math.max(ls, i - n), kind: "exclusive" }
      case "l":
      case " ":
      case "<right>":
        return { to: Math.min(forOperator ? le : Math.max(ls, le - 1), i + n), kind: "exclusive" }
      case "j":
      case "<down>":
        return { to: verticalMove(text, i, n, this.wantColumn), kind: "linewise", vertical: true }
      case "k":
      case "<up>":
        return { to: verticalMove(text, i, -n, this.wantColumn), kind: "linewise", vertical: true }
      case "0":
      case "<home>":
        return { to: ls, kind: "exclusive" }
      case "^":
        return { to: firstNonBlank(text, i), kind: "exclusive" }
      case "$":
      case "<end>": {
        const end = lineEnd(text, verticalMove(text, i, n - 1, 0))
        this.wantColumn = Number.POSITIVE_INFINITY
        return { to: end, kind: "exclusive", vertical: true }
      }
      case "g_": {
        let end = lineEnd(text, verticalMove(text, i, n - 1, 0)) - 1
        while (end > ls && (text[end] === " " || text[end] === "\t")) end--
        return { to: Math.max(end, lineStart(text, end)), kind: "inclusive" }
      }
      case "_":
        return { to: firstNonBlank(text, verticalMove(text, i, n - 1, 0)), kind: "linewise" }
      case "|":
        return { to: Math.min(ls + n - 1, le), kind: "exclusive" }
      case "w":
      case "W":
        return { to: repeat((p) => wordForward(text, p, motion.key === "W")), kind: "exclusive" }
      case "b":
      case "B":
        return { to: repeat((p) => wordBackward(text, p, motion.key === "B")), kind: "exclusive" }
      case "e":
      case "E":
        return { to: repeat((p) => wordEnd(text, p, motion.key === "E")), kind: "inclusive" }
      case "ge":
      case "gE":
        return { to: repeat((p) => wordEndBackward(text, p, motion.key === "gE")), kind: "inclusive" }
      case "G":
      case "gg": {
        const last = lineCount(text) - 1
        const line = count !== undefined ? Math.min(count - 1, last) : motion.key === "G" ? last : 0
        return { to: firstNonBlank(text, lineStartOf(text, line)), kind: "linewise" }
      }
      case "{":
      case "}": {
        // Paragraph motions: skip blank lines, then the paragraph, landing on the next blank line.
        const lines = text.split("\n")
        let line = lineIndex(text, i)
        for (let k = 0; k < n; k++) {
          if (motion.key === "}") {
            while (line < lines.length && lines[line] === "") line++
            while (line < lines.length && lines[line] !== "") line++
            if (line >= lines.length) return { to: text.length, kind: "exclusive" }
          } else {
            while (line > 0 && lines[line] === "") line--
            while (line > 0 && lines[line] !== "") line--
            if (line <= 0) return { to: 0, kind: "exclusive" }
          }
        }
        return { to: lineStartOf(text, line), kind: "exclusive" }
      }
      case "%": {
        const to = matchPair(text, i)
        return to === undefined ? undefined : { to, kind: "inclusive" }
      }
      case "f":
      case "F":
      case "t":
      case "T": {
        const kind = motion.key
        this.lastFind = { kind, char: motion.arg! }
        const to = findInLine(text, i, kind, motion.arg!, n)
        return to === undefined ? undefined : { to, kind: kind === "f" || kind === "t" ? "inclusive" : "exclusive" }
      }
      case ";":
      case ",": {
        if (!this.lastFind) return undefined
        const flip = { f: "F", F: "f", t: "T", T: "t" } as const
        const kind = motion.key === ";" ? this.lastFind.kind : flip[this.lastFind.kind]
        const to = findInLine(text, i, kind, this.lastFind.char, n, true)
        return to === undefined ? undefined : { to, kind: kind === "f" || kind === "t" ? "inclusive" : "exclusive" }
      }
    }
    return undefined
  }

  private textObject(snapshot: Snapshot, object: TextObject, count: number | undefined): Range | undefined {
    const { text, cursor } = snapshot
    switch (object.obj) {
      case "w":
      case "W":
        return wordObject(text, cursor, object.around, object.obj === "W")
      case '"':
      case "'":
      case "`":
        return quoteObject(text, cursor, object.obj, object.around)
      case "(":
      case ")":
      case "b":
        return bracketObject(text, cursor, "(", object.around, count)
      case "[":
      case "]":
        return bracketObject(text, cursor, "[", object.around, count)
      case "{":
      case "}":
      case "B":
        return bracketObject(text, cursor, "{", object.around, count)
      case "<":
      case ">":
        return bracketObject(text, cursor, "<", object.around, count)
    }
    return undefined
  }

  // ---------------------------------------------------------------------------
  // Normal mode

  private executeNormal(command: EditCommand) {
    if (command.type === "motion") {
      const result = this.motion(this.host.read(), command.motion, command.count, false)
      if (!result) return
      const { text } = this.host.read()
      this.host.setCursor(clampNormal(text, result.to))
      if (!result.vertical) this.updateWantColumn()
      return
    }
    if (command.type === "object") return

    const repeatable = command.type === "operator" ? command.op !== "y" : REPEATABLE.has(command.key)
    if (command.type === "action" && command.key === ".") return this.repeatLast(command.count)
    if (repeatable && !this.replaying) this.lastChange = { command }

    // Actions manage their own undo entries; operators other than yank are one change each.
    const before = command.type === "operator" && command.op !== "y" ? this.beginChange() : undefined
    if (command.type === "operator") this.runOperator(command)
    else this.runAction(command)
    if (before) this.endChange(before)
    if (this.currentMode === "normal") {
      const { text, cursor } = this.host.read()
      this.host.setCursor(clampNormal(text, cursor))
      this.updateWantColumn()
    }
  }

  private repeatLast(count: number | undefined) {
    const last = this.lastChange
    if (!last) return
    const command = count === undefined ? last.command : { ...last.command, count }
    this.replaying = true
    try {
      this.executeNormal(command)
      if (this.currentMode === "insert") {
        const { text, cursor } = this.host.read()
        const inserted = last.inserted ?? ""
        this.host.write({ text: text.slice(0, cursor) + inserted + text.slice(cursor), cursor: cursor + inserted.length })
        this.leaveInsert()
      }
    } finally {
      this.replaying = false
    }
  }

  private operatorRange(snapshot: Snapshot, command: Extract<Command, { type: "operator" }>): (Range & { linewise: boolean }) | undefined {
    const { text, cursor: i } = snapshot
    const { target } = command
    if ("line" in target) {
      const lastLine = verticalMove(text, i, (command.count ?? 1) - 1, 0)
      return { start: lineStart(text, i), end: lineEnd(text, lastLine), linewise: true }
    }
    if ("object" in target) {
      const range = this.textObject(snapshot, target.object, command.count)
      return range && { ...range, linewise: false }
    }
    let motion = target.motion
    let result: MotionResult | undefined
    // `cw` on a word behaves like `ce`, and changes only the word under the cursor.
    if (command.op === "c" && (motion.key === "w" || motion.key === "W") && charClass(text[i], false) !== 0) {
      const big = motion.key === "W"
      let p = i
      const cls = charClass(text[p], big)
      while (p + 1 < text.length && charClass(text[p + 1], big) === cls) p++
      for (let k = 1; k < (command.count ?? 1); k++) p = wordEnd(text, p, big)
      result = { to: p, kind: "inclusive" }
      motion = { key: "e" }
    } else result = this.motion(snapshot, motion, command.count, true)
    if (!result) return undefined
    if (result.kind === "linewise") {
      const a = Math.min(i, result.to)
      const b = Math.max(i, result.to)
      return { start: lineStart(text, a), end: lineEnd(text, b), linewise: true }
    }
    let start = Math.min(i, result.to)
    let end = Math.max(i, result.to)
    if (result.kind === "inclusive") end = Math.min(text.length, end + 1)
    // An exclusive forward motion that lands at the start of a later line does not take the line break with it.
    else if (result.to > i && end > start && text[end - 1] === "\n" && lineIndex(text, start) !== lineIndex(text, end)) end--
    if (start === end && result.kind === "exclusive") return undefined
    if (start > end) [start, end] = [end, start]
    return { start, end, linewise: false }
  }

  private runOperator(command: Extract<Command, { type: "operator" }>) {
    const snapshot = this.host.read()
    const range = this.operatorRange(snapshot, command)
    if (!range) return
    this.applyOperator(command.op, range, command.register, snapshot)
  }

  private applyOperator(op: Operator, range: Range & { linewise: boolean }, register: string | undefined, snapshot: Snapshot) {
    const { text, cursor } = snapshot
    const { start, end, linewise } = range
    const chunk = text.slice(start, end)
    if (op === "y") {
      this.store(register, { text: chunk, linewise }, true)
      if (!linewise) this.host.setCursor(start)
      else if (lineIndex(text, cursor) > lineIndex(text, start)) {
        // `yk` and friends move the cursor up to the first yanked line, keeping the column.
        this.host.setCursor(Math.min(start + (cursor - lineStart(text, cursor)), lineEnd(text, start)))
      }
      return
    }
    if (op === "g~" || op === "gu" || op === "gU") {
      const mapped = op === "g~" ? toggleCase(chunk) : op === "gu" ? chunk.toLowerCase() : chunk.toUpperCase()
      this.host.write({ text: text.slice(0, start) + mapped + text.slice(end), cursor: start })
      return
    }
    this.store(register, { text: chunk, linewise }, false)
    if (op === "c") {
      this.host.write({ text: text.slice(0, start) + text.slice(end), cursor: start })
      this.enterInsert(start, !this.replaying, this.host.read())
      return
    }
    if (!linewise) {
      const next = text.slice(0, start) + text.slice(end)
      this.host.write({ text: next, cursor: clampNormal(next, start) })
      return
    }
    // Delete whole lines, including one adjoining line break.
    let from = start
    let to = end
    if (to < text.length) to++
    else if (from > 0) from--
    const next = text.slice(0, from) + text.slice(to)
    this.host.write({ text: next, cursor: firstNonBlank(next, Math.min(from === start ? from : from + 1, next.length)) })
  }

  private paste(register: string | undefined, after: boolean, count: number, replace?: Range & { linewise: boolean }) {
    const value = this.load(register)
    if (!value) return
    let { text, cursor } = this.host.read()
    if (replace) {
      // Visual put: the replaced text goes to the unnamed register, like Vim.
      this.store(undefined, { text: text.slice(replace.start, replace.end), linewise: replace.linewise }, false)
      if (replace.linewise && !value.linewise) {
        text = text.slice(0, replace.start) + value.text.repeat(count) + text.slice(replace.end)
        this.host.write({ text, cursor: replace.start })
        return
      }
      text = text.slice(0, replace.start) + text.slice(replace.end)
      cursor = replace.start
      if (value.linewise && !replace.linewise) {
        const body = Array.from({ length: count }, () => value.text).join("\n")
        text = `${text.slice(0, cursor)}\n${body}\n${text.slice(cursor)}`
        this.host.write({ text, cursor: cursor + 1 })
        return
      }
      if (value.linewise) {
        const body = Array.from({ length: count }, () => value.text).join("\n")
        text = text.slice(0, cursor) + body + text.slice(cursor)
        this.host.write({ text, cursor })
        return
      }
      const body = value.text.repeat(count)
      text = text.slice(0, cursor) + body + text.slice(cursor)
      this.host.write({ text, cursor: Math.max(cursor, cursor + body.length - 1) })
      return
    }
    if (value.linewise) {
      const body = Array.from({ length: count }, () => value.text).join("\n")
      if (after) {
        const at = lineEnd(text, cursor)
        const next = `${text.slice(0, at)}\n${body}${text.slice(at)}`
        this.host.write({ text: next, cursor: firstNonBlank(next, at + 1) })
      } else {
        const at = lineStart(text, cursor)
        const next = `${text.slice(0, at)}${body}\n${text.slice(at)}`
        this.host.write({ text: next, cursor: firstNonBlank(next, at) })
      }
      return
    }
    const body = value.text.repeat(count)
    const onChar = cursor < text.length && text[cursor] !== "\n"
    const at = after && onChar ? cursor + 1 : cursor
    this.host.write({ text: text.slice(0, at) + body + text.slice(at), cursor: at + body.length - 1 })
  }

  private join(start: number, lines: number) {
    let { text } = this.host.read()
    let cursor = start
    for (let k = 0; k < lines - 1; k++) {
      const end = lineEnd(text, cursor)
      if (end >= text.length) break
      let next = end + 1
      while (next < text.length && (text[next] === " " || text[next] === "\t")) next++
      const left = text.slice(0, end).replace(/[ \t]+$/, "")
      const nextChar = text[next]
      const glue = nextChar === undefined || nextChar === "\n" || nextChar === ")" || left.length === lineStart(text, end) ? "" : " "
      text = left + glue + text.slice(next)
      cursor = left.length
    }
    this.host.write({ text, cursor })
  }

  private runAction(command: Extract<Command, { type: "action" }>) {
    const snapshot = this.host.read()
    const { text, cursor } = snapshot
    const count = command.count ?? 1
    const ls = lineStart(text, cursor)
    const le = lineEnd(text, cursor)
    const op = (operator: Operator, motion: Motion | "line") =>
      this.runOperator({
        type: "operator",
        op: operator,
        count: command.count,
        register: command.register,
        target: motion === "line" ? { line: true } : { motion },
      })
    const change = <T>(run: () => T) => {
      const before = this.beginChange()
      run()
      this.endChange(before)
    }

    switch (command.key) {
      case "x":
      case "<del>":
        if (ls !== le) change(() => op("d", { key: "l" }))
        return
      case "X":
        if (cursor > ls) change(() => op("d", { key: "h" }))
        return
      case "D":
        return change(() => op("d", { key: "$" }))
      case "C":
        return change(() => op("c", { key: "$" }))
      case "s":
        return change(() => (ls === le ? this.enterInsert(cursor, !this.replaying, this.host.read()) : op("c", { key: "l" })))
      case "S":
        return change(() => op("c", "line"))
      case "Y":
        return op("y", "line")
      case "p":
      case "P":
        return change(() => this.paste(command.register, command.key === "p", count))
      case "J":
        return change(() => this.join(cursor, Math.max(2, count)))
      case "~": {
        const end = Math.min(le, cursor + count)
        if (end === cursor) return
        return change(() =>
          this.host.write({ text: text.slice(0, cursor) + toggleCase(text.slice(cursor, end)) + text.slice(end), cursor: clampNormal(text, end) }),
        )
      }
      case "r": {
        if (cursor + count > le) return
        const replacement = command.arg!.repeat(count)
        return change(() => this.host.write({ text: text.slice(0, cursor) + replacement + text.slice(cursor + count), cursor: cursor + count - 1 }))
      }
      case "u":
        return this.undo(count)
      case "<C-r>":
        return this.redo(count)
      case "i":
      case "a":
      case "I":
      case "A": {
        const before = this.beginChange()
        const at =
          command.key === "i" ? cursor
          : command.key === "a" ? (cursor < le ? cursor + 1 : cursor)
          : command.key === "I" ? firstNonBlank(text, cursor)
          : le
        return this.enterInsert(at, !this.replaying, before)
      }
      case "o":
      case "O": {
        const before = this.beginChange()
        const at = command.key === "o" ? le : ls
        this.host.write({ text: `${text.slice(0, at)}\n${text.slice(at)}`, cursor: command.key === "o" ? at + 1 : at })
        // The new line belongs to the command; only what is typed afterwards is recorded for `.`.
        return this.enterInsert(command.key === "o" ? at + 1 : at, !this.replaying, this.host.read())
      }
      case "v":
      case "V":
        this.anchor = cursor
        this.setMode(command.key === "v" ? "visual" : "visual-line")
        this.renderSelection()
        return
    }
  }

  // ---------------------------------------------------------------------------
  // Visual mode

  private visualRange(): Range & { linewise: boolean } {
    const { text, cursor } = this.host.read()
    const a = Math.min(this.anchor, cursor)
    const b = Math.max(this.anchor, cursor)
    if (this.currentMode === "visual-line") return { start: lineStart(text, a), end: lineEnd(text, b), linewise: true }
    return { start: a, end: Math.min(text.length, b + 1), linewise: false }
  }

  private renderSelection() {
    const range = this.visualRange()
    this.host.select(range.end > range.start ? range : undefined)
  }

  private exitVisual(mode: Mode = "normal") {
    this.host.select(undefined)
    this.setMode(mode)
  }

  private executeVisual(command: EditCommand) {
    const snapshot = this.host.read()
    const { text } = snapshot
    if (command.type === "motion") {
      const result = this.motion(snapshot, command.motion, command.count, false)
      if (!result) return
      this.host.setCursor(clampNormal(text, result.to))
      if (!result.vertical) this.updateWantColumn()
      return this.renderSelection()
    }
    if (command.type === "object") {
      const range = this.textObject(snapshot, command.object, command.count)
      if (!range || range.end <= range.start) return
      this.anchor = range.start
      this.host.setCursor(range.end - 1)
      return this.renderSelection()
    }
    if (command.type !== "action") return

    const range = this.visualRange()
    const lineRange = { start: lineStart(text, range.start), end: lineEnd(text, Math.max(range.start, range.end - 1)), linewise: true }
    const withChange = (run: () => void) => {
      const before = this.beginChange()
      run()
      this.endChange(before)
    }
    switch (command.key) {
      case "<esc>":
        return this.exitVisual()
      case "v":
      case "V": {
        const target = command.key === "v" ? "visual" : "visual-line"
        if (this.currentMode === target) return this.exitVisual()
        this.setMode(target)
        return this.renderSelection()
      }
      case "o": {
        const { cursor } = snapshot
        this.host.setCursor(this.anchor)
        this.anchor = cursor
        return this.renderSelection()
      }
      case "y":
      case "Y":
        this.exitVisual()
        return this.applyOperator("y", command.key === "Y" ? lineRange : range, command.register, snapshot)
      case "d":
      case "x":
      case "<del>":
      case "X":
      case "D":
        this.exitVisual()
        return withChange(() => this.applyOperator("d", command.key === "X" || command.key === "D" ? lineRange : range, command.register, snapshot))
      case "c":
      case "s":
      case "C":
      case "S":
      case "R": {
        this.exitVisual()
        const target = command.key === "c" || command.key === "s" ? range : lineRange
        return withChange(() => this.applyOperator("c", target, command.register, snapshot))
      }
      case "~":
      case "u":
      case "U": {
        this.exitVisual()
        const op = command.key === "~" ? "g~" : command.key === "u" ? "gu" : "gU"
        return withChange(() => this.applyOperator(op, range, undefined, snapshot))
      }
      case "r": {
        this.exitVisual()
        const replaced = text.slice(range.start, range.end).replace(/[^\n]/g, command.arg!)
        return withChange(() => this.host.write({ text: text.slice(0, range.start) + replaced + text.slice(range.end), cursor: range.start }))
      }
      case "J": {
        this.exitVisual()
        const lines = lineIndex(text, range.end - 1) - lineIndex(text, range.start) + 1
        return withChange(() => this.join(range.start, Math.max(2, lines)))
      }
      case "p":
      case "P":
        this.exitVisual()
        return withChange(() => this.paste(command.register, true, command.count ?? 1, range))
      case "I":
      case "A": {
        this.exitVisual()
        const before = this.beginChange()
        return this.enterInsert(command.key === "I" ? range.start : range.end, false, before)
      }
    }
  }
}
