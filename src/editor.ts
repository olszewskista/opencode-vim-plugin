import { execFileSync } from "node:child_process"
import type { CliRenderer, CursorStyleOptions, EditBufferRenderable, KeyEvent, RGBA } from "@opentui/core"
import type { Host, Mode, Scroll, Snapshot, Token } from "./vim/engine"
import type { Range } from "./vim/text"

/**
 * OpenTUI addresses the buffer in display offsets (cells, plus one per line break), while the
 * engine works in string indices. Plain printable ASCII maps 1:1, so the conversion is skipped then.
 */
const SIMPLE = /^[\x20-\x7e\n]*$/

function toOffset(editor: EditBufferRenderable, text: string, index: number): number {
  if (SIMPLE.test(text) || typeof editor.editBuffer.measureText !== "function") return index
  return editor.editBuffer.measureText(text.slice(0, index))
}

function toIndex(editor: EditBufferRenderable, text: string, offset: number): number {
  if (SIMPLE.test(text) || typeof editor.editBuffer.measureText !== "function") return Math.min(offset, text.length)
  let lo = 0
  let hi = text.length
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (editor.editBuffer.measureText(text.slice(0, mid)) <= offset) lo = mid
    else hi = mid - 1
  }
  // Never split a surrogate pair.
  if (lo > 0 && lo < text.length && /[\uDC00-\uDFFF]/.test(text[lo]!)) lo--
  return lo
}

export interface CursorShapes {
  readonly normal: CursorStyleOptions["style"]
  readonly insert: CursorStyleOptions["style"]
}

export interface EditorHostOptions {
  readonly renderer: CliRenderer
  readonly cursor: CursorShapes
  readonly selection: () => { bg?: RGBA; fg?: RGBA }
  readonly onMode: (mode: Mode) => void
  /** Scrolls the chat around the prompt. Returns false when there is nothing to scroll. */
  readonly onScroll: (direction: Scroll, count: number) => boolean
  /** Opens a search of the chat. Returns false when there is no chat to search. */
  readonly onSearch: () => boolean
}

/** Drives whichever prompt textarea is attached, so one engine (and its registers) serves every prompt. */
export class EditorHost implements Host {
  private editor: EditBufferRenderable | undefined
  private readonly originalCursor = new WeakMap<EditBufferRenderable, CursorStyleOptions>()
  private mode: Mode = "insert"

  constructor(private readonly options: EditorHostOptions) {}

  get attached(): EditBufferRenderable | undefined {
    return this.editor
  }

  attach(editor: EditBufferRenderable | undefined) {
    if (editor === this.editor) return
    this.restore()
    this.editor = editor
    if (editor && !this.originalCursor.has(editor)) this.originalCursor.set(editor, { ...editor.cursorStyle })
    this.applyCursor()
  }

  /** Puts the cursor back the way OpenCode had it and clears any visual highlight. */
  restore() {
    const editor = this.editor
    if (!editor || editor.isDestroyed) return
    editor.editorView.resetSelection()
    const original = this.originalCursor.get(editor)
    if (original) editor.cursorStyle = original
    editor.requestRender()
  }

  read(): Snapshot {
    const editor = this.editor
    if (!editor) return { text: "", cursor: 0 }
    const text = editor.plainText
    return { text, cursor: toIndex(editor, text, editor.cursorOffset) }
  }

  write(next: Snapshot) {
    const editor = this.editor
    if (!editor) return
    const current = editor.plainText
    if (current !== next.text) {
      // Apply only the changed span so prompt extmarks (file and paste chips) outside it survive.
      let prefix = 0
      while (prefix < current.length && prefix < next.text.length && current[prefix] === next.text[prefix]) prefix++
      if (prefix > 0 && /[\uDC00-\uDFFF]/.test(current[prefix] ?? "")) prefix--
      let suffix = 0
      while (
        suffix < current.length - prefix &&
        suffix < next.text.length - prefix &&
        current[current.length - 1 - suffix] === next.text[next.text.length - 1 - suffix]
      )
        suffix++
      if (suffix > 0 && /[\uD800-\uDBFF]/.test(current[current.length - suffix - 1] ?? "")) suffix--
      const startOffset = toOffset(editor, current, prefix)
      const endOffset = toOffset(editor, current, current.length - suffix)
      if (endOffset > startOffset) {
        const from = editor.editBuffer.offsetToPosition(startOffset)
        const to = editor.editBuffer.offsetToPosition(endOffset)
        if (from && to) editor.deleteRange(from.row, from.col, to.row, to.col)
      }
      editor.cursorOffset = startOffset
      const inserted = next.text.slice(prefix, next.text.length - suffix)
      if (inserted) editor.insertText(inserted)
    }
    this.setCursor(next.cursor)
  }

  setCursor(index: number) {
    const editor = this.editor
    if (!editor) return
    const text = editor.plainText
    editor.cursorOffset = toOffset(editor, text, Math.max(0, Math.min(index, text.length)))
  }

  select(range: Range | undefined) {
    const editor = this.editor
    if (!editor) return
    if (!range) editor.editorView.resetSelection()
    else {
      const text = editor.plainText
      const colors = this.options.selection()
      editor.editorView.setSelection(
        toOffset(editor, text, range.start),
        toOffset(editor, text, range.end),
        editor.selectionBg ?? colors.bg,
        editor.selectionFg ?? colors.fg,
      )
    }
    editor.requestRender()
  }

  modeChanged(mode: Mode) {
    this.mode = mode
    this.applyCursor()
    this.options.onMode(mode)
  }

  private applyCursor() {
    const editor = this.editor
    if (!editor || editor.isDestroyed) return
    const original = this.originalCursor.get(editor) ?? {}
    const style = this.mode === "insert" ? this.options.cursor.insert : this.options.cursor.normal
    editor.cursorStyle = { ...original, style, blinking: this.mode === "insert" ? original.blinking : false }
    editor.requestRender()
  }

  scroll(direction: Scroll, count: number): boolean {
    return this.options.onScroll(direction, count)
  }

  search(): boolean {
    return this.options.onSearch()
  }

  clipboardWrite(text: string) {
    if (!writeSystemClipboard(text)) this.options.renderer.copyToClipboardOSC52?.(text)
  }

  clipboardRead(): string | undefined {
    return readSystemClipboard()
  }
}

const CLIPBOARD_WRITERS: Record<string, string[][]> = {
  darwin: [["pbcopy"]],
  linux: [["wl-copy"], ["xclip", "-selection", "clipboard"], ["xsel", "--clipboard", "--input"]],
  win32: [["clip"]],
}

const CLIPBOARD_READERS: Record<string, string[][]> = {
  darwin: [["pbpaste"]],
  linux: [["wl-paste", "--no-newline"], ["xclip", "-selection", "clipboard", "-o"], ["xsel", "--clipboard", "--output"]],
  win32: [["powershell", "-NoProfile", "-Command", "Get-Clipboard -Raw"]],
}

function writeSystemClipboard(text: string): boolean {
  for (const [command, ...args] of CLIPBOARD_WRITERS[process.platform] ?? []) {
    try {
      execFileSync(command!, args, { input: text, stdio: ["pipe", "ignore", "ignore"], timeout: 1000 })
      return true
    } catch {}
  }
  return false
}

function readSystemClipboard(): string | undefined {
  for (const [command, ...args] of CLIPBOARD_READERS[process.platform] ?? []) {
    try {
      return execFileSync(command!, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 1000 }).replace(/\r\n/g, "\n")
    } catch {}
  }
  return undefined
}

const NAMED: Record<string, Token> = {
  escape: "<esc>",
  return: "<CR>",
  enter: "<CR>",
  linefeed: "<CR>",
  backspace: "<bs>",
  delete: "<del>",
  left: "<left>",
  right: "<right>",
  up: "<up>",
  down: "<down>",
  home: "<home>",
  end: "<end>",
  space: " ",
}

/**
 * Ctrl chords the engine understands: redo, plus the scroll keys. Apart from `ctrl+d`/`ctrl+u`, the engine passes
 * them through in Insert mode, so OpenCode's own bindings (such as `ctrl+e` for end of line) still work there.
 */
const CTRL_KEYS = new Set(["r", "e", "y", "d", "u", "f", "b"])

/** Converts an OpenTUI key event into an engine token, or undefined for keys OpenCode should handle. */
export function toToken(event: KeyEvent): Token | undefined {
  const { name } = event
  if (event.ctrl && !event.meta && name === "[") return "<esc>"
  if (event.ctrl && !event.meta && !event.option && !event.shift && CTRL_KEYS.has(name)) return `<C-${name}>`
  if (event.ctrl || event.meta || event.option || event.super || event.hyper) return undefined
  const named = NAMED[name]
  if (named) return named
  const sequence = event.sequence
  if (sequence && [...sequence].length === 1 && sequence >= " " && sequence !== "\x7f") return sequence
  if ([...name].length === 1) return event.shift ? name.toUpperCase() : name
  return undefined
}
