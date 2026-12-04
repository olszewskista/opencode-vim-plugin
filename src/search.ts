import type { CliRenderer, EditBufferRenderable, KeyEvent, ParsedKey } from "@opentui/core"
import { toToken } from "./editor"

/** The keymap mode OpenCode's find bar pushes while it is open. */
export const FIND_MODE = "find"

/**
 * Keys the find bar binds itself. Its next/previous/close bindings are inline commands with no ID, so they can only be
 * reached by key.
 */
const KEYS = {
  next: { name: "down", sequence: "\x1b[B" },
  previous: { name: "up", sequence: "\x1b[A" },
  close: { name: "escape", sequence: "\x1b" },
} as const

/** The find bar's query field: an OpenTUI input, which is an edit buffer with a `value`. */
type QueryInput = EditBufferRenderable & { value: string }

const isQueryInput = (editor: EditBufferRenderable | null | undefined): editor is QueryInput =>
  !!editor && !editor.isDestroyed && "value" in editor && typeof editor.value === "string"

const isPlainEnter = (event: KeyEvent) =>
  (event.name === "return" || event.name === "enter") && !event.shift && !event.ctrl && !event.meta && !event.option

const isChord = (event: KeyEvent, name: string) =>
  event.ctrl && !event.meta && !event.option && !event.shift && event.name === name

export interface SessionSearchOptions {
  readonly renderer: CliRenderer
  /** The current OpenCode keymap mode. */
  readonly keymapMode: () => string
  /** Opens OpenCode's find bar. Returns false when it isn't available here. */
  readonly open: () => boolean
}

/**
 * Vim's `/`, `n` and `N` on top of OpenCode's "Find in session" bar, which does the matching, highlighting and
 * scrolling. While the bar is open, keys go through two states:
 * - typing: keys edit the query as usual. `Enter` confirms it instead of jumping to the next match.
 * - browsing: `n` / `ctrl+n` and `N` / `ctrl+p` move between matches (with a count), `/` starts a new query, and other
 *   printable keys are ignored so they can't change the query. `Esc` still closes the bar.
 */
export class SessionSearch {
  private state: "typing" | "browsing" | undefined
  private count = ""
  private lastQuery = ""
  private input: QueryInput | undefined
  private injecting = false

  constructor(private readonly options: SessionSearchOptions) {}

  /** Whether a key event is one the search injected itself, which every other handler must ignore. */
  get busy(): boolean {
    return this.injecting
  }

  /** Handles `/` from the prompt. Returns false when there is no chat to search. */
  start(): boolean {
    if (!this.options.open()) return false
    this.reset()
    this.state = "typing"
    return true
  }

  /** Handles a key while the find bar is open. Returns false (and forgets the search state) when it isn't. */
  handle(event: KeyEvent): boolean {
    if (this.options.keymapMode() !== FIND_MODE) {
      this.reset()
      return false
    }
    // The bar may also have been opened with OpenCode's own binding.
    this.state ??= "typing"
    if (this.state === "typing") this.handleTyping(event)
    else this.handleBrowsing(event)
    return true
  }

  private handleTyping(event: KeyEvent) {
    const focused = this.options.renderer.currentFocusedEditor
    if (isQueryInput(focused)) this.input = focused
    if (!isPlainEnter(event)) return
    consume(event)
    const input = this.input
    if (!input || input.isDestroyed) return
    if (input.value === "") {
      // Like Vim, an empty search repeats the last one.
      if (!this.lastQuery) return this.press(KEYS.close)
      input.value = this.lastQuery
    }
    this.lastQuery = input.value
    // The query keeps focus, so closing the bar returns to the prompt exactly as OpenCode expects.
    this.state = "browsing"
    this.count = ""
  }

  private handleBrowsing(event: KeyEvent) {
    if (isChord(event, "n") || isChord(event, "p")) {
      consume(event)
      return this.move(event.name === "n" ? 1 : -1)
    }
    const token = toToken(event)
    if (token === undefined || [...token].length !== 1) {
      // Esc, Enter, arrows and other chords keep their find-bar meaning.
      this.count = ""
      return
    }
    consume(event)
    if (/^[1-9]$/.test(token) || (token === "0" && this.count)) {
      this.count += token
      return
    }
    if (token === "n" || token === "N") return this.move(token === "n" ? 1 : -1)
    this.count = ""
    if (token === "/") {
      const input = this.input
      if (!input || input.isDestroyed) return
      this.state = "typing"
      input.value = ""
    }
  }

  private move(direction: 1 | -1) {
    const times = Math.min(Number(this.count || 1), 1000)
    this.count = ""
    for (let k = 0; k < times; k++) this.press(direction === 1 ? KEYS.next : KEYS.previous)
  }

  /** Sends a key through OpenTUI's input pipeline, so the find bar's own bindings handle it. */
  private press(key: { readonly name: string; readonly sequence: string }) {
    const parsed: ParsedKey = {
      name: key.name,
      ctrl: false,
      meta: false,
      shift: false,
      option: false,
      sequence: key.sequence,
      raw: key.sequence,
      number: false,
      eventType: "press",
      source: "raw",
    }
    this.injecting = true
    try {
      this.options.renderer.keyInput.processParsedKey(parsed)
    } finally {
      this.injecting = false
    }
  }

  private reset() {
    this.state = undefined
    this.count = ""
    this.input = undefined
  }
}

function consume(event: KeyEvent) {
  event.preventDefault()
  event.stopPropagation()
}
