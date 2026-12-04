/** @jsxImportSource @opentui/solid */
import type { CursorStyleOptions, EditBufferRenderable, KeyEvent } from "@opentui/core"
import { Plugin } from "@opencode/plugin/tui"
import { EditorHost, toToken } from "./editor"
import { SessionSearch } from "./search"
import { type Mode, type Scroll, VimEngine } from "./vim/engine"

type CursorStyle = NonNullable<CursorStyleOptions["style"]>

interface Options {
  readonly initialMode: "insert" | "normal"
  readonly systemClipboard: boolean
  readonly indicator: boolean
  readonly cursor: { readonly normal: CursorStyle; readonly insert: CursorStyle }
}

const CURSOR_STYLES = new Set<string>(["block", "line", "underline"])

function readOptions(raw: Readonly<Record<string, any>>): Options {
  const cursor = (raw.cursor ?? {}) as Record<string, unknown>
  const style = (value: unknown, fallback: CursorStyle) =>
    typeof value === "string" && CURSOR_STYLES.has(value) ? (value as CursorStyle) : fallback
  return {
    initialMode: raw.initialMode === "normal" ? "normal" : "insert",
    systemClipboard: raw.systemClipboard === true,
    indicator: raw.indicator !== false,
    cursor: { normal: style(cursor.normal, "block"), insert: style(cursor.insert, "line") },
  }
}

const LABELS: Record<Mode, string> = {
  normal: "NORMAL",
  insert: "INSERT",
  visual: "VISUAL",
  "visual-line": "V-LINE",
}

/** OpenCode's own message-scroll commands, so Vim keys scroll exactly like its PageUp/PageDown bindings. */
const SCROLL_COMMANDS: Record<Scroll, string> = {
  "line-down": "session.line.down",
  "line-up": "session.line.up",
  "half-page-down": "session.half.page.down",
  "half-page-up": "session.half.page.up",
  "page-down": "session.page.down",
  "page-up": "session.page.up",
}

/** OpenCode's "Find in session" bar. It sits behind the experimental `session-find` flag. */
const FIND_COMMAND = "session.find"

export default Plugin.define({
  id: "vim",
  setup(context) {
    const options = readOptions(context.options)
    const renderer = context.renderer
    const [settings, updateSettings] = context.storage.store("settings", { initial: { enabled: true } })
    const [view, setView] = context.storage.memory("view", {
      initial: { mode: options.initialMode as Mode, pending: "" },
    })

    /** Whether a command is reachable and enabled right now. */
    const commandAvailable = (id: string) =>
      context.keymap.commands().some((command) => {
        if (command.id !== id) return false
        return typeof command.enabled === "function" ? command.enabled() : command.enabled !== false
      })

    const search = new SessionSearch({
      renderer,
      keymapMode: () => context.keymap.mode.current(),
      open: () => {
        // Only a session has a chat to search; elsewhere `/` does nothing, as before.
        if (context.ui.router.current().type !== "session") return false
        if (!commandAvailable(FIND_COMMAND)) {
          context.ui.toast.show({
            message: 'Searching the chat needs OpenCode\'s experimental "Find in session" feature. Turn it on under Experiments in the settings.',
            variant: "warning",
            duration: 5000,
          })
          return false
        }
        context.keymap.dispatch(FIND_COMMAND)
        return true
      },
    })

    const host = new EditorHost({
      renderer,
      cursor: options.cursor,
      selection: () => ({ bg: context.theme.background.raised.max, fg: context.theme.text.base }),
      onMode: (mode) => setView((draft) => void (draft.mode = mode)),
      onScroll: (direction, count) => {
        // Only a session has a chat to scroll; elsewhere the key keeps its OpenCode meaning.
        if (context.ui.router.current().type !== "session") return false
        const id = SCROLL_COMMANDS[direction]
        if (!context.keymap.commands().some((command) => command.id === id)) return false
        for (let k = 0; k < count; k++) context.keymap.dispatch(id)
        return true
      },
      onSearch: () => search.start(),
    })
    const engine = new VimEngine(host, { systemClipboard: options.systemClipboard })

    const syncView = () =>
      setView((draft) => {
        draft.mode = engine.mode
        draft.pending = engine.pendingKeys
      })

    /** The OpenCode prompt textarea, if it currently owns keyboard input. */
    const promptEditor = (): EditBufferRenderable | undefined => {
      const route = context.ui.router.current()
      if (route.type !== "home" && route.type !== "session") return undefined
      const mode = context.keymap.mode.current()
      if (mode !== "base" && mode !== "autocomplete") return undefined
      const editor = renderer.currentFocusedEditor
      if (!editor || editor !== renderer.currentFocusedRenderable || editor.isDestroyed) return undefined
      return editor
    }

    const attach = (editor: EditBufferRenderable) => {
      if (host.attached === editor) return
      host.attach(editor)
      engine.reset(options.initialMode, { clearHistory: true })
    }

    let submitCheck: ReturnType<typeof setTimeout> | undefined
    const afterSubmit = () => {
      // OpenCode clears the prompt once a message is sent; start the next one fresh.
      clearTimeout(submitCheck)
      submitCheck = setTimeout(() => {
        const editor = host.attached
        if (!editor || editor.isDestroyed || editor.plainText !== "") return
        engine.reset(options.initialMode, { clearHistory: true })
        syncView()
      }, 50)
    }

    const onKey = (event: KeyEvent) => {
      if (event.eventType === "release" || event.defaultPrevented || !settings.enabled || search.busy) return
      // While OpenCode's find bar is open, `n`/`N` browse its matches.
      if (search.handle(event)) return
      const editor = promptEditor()
      if (!editor) return
      attach(editor)

      const token = toToken(event)
      if (token === undefined) {
        // Ctrl/Alt chords, Tab, etc. belong to OpenCode.
        engine.clearPending()
        syncView()
        return
      }

      // With the autocomplete popup open, Escape closes it in OpenCode and also leaves insert mode.
      if (context.keymap.mode.current() === "autocomplete" && engine.mode === "insert") {
        if (token === "<esc>") engine.feed(token)
        syncView()
        return
      }

      const consumed = engine.feed(token)
      if (consumed) {
        event.preventDefault()
        event.stopPropagation()
      } else if (token === "<CR>") afterSubmit()
      syncView()
    }

    const enable = (enabled: boolean) => {
      void updateSettings((draft) => void (draft.enabled = enabled))
      if (!enabled) {
        host.restore()
        host.attach(undefined)
      }
      syncView()
      context.ui.toast.show({ message: enabled ? "Vim mode enabled" : "Vim mode disabled", variant: "info", duration: 2000 })
    }

    // Run before OpenCode's keymap so consumed keys never reach the textarea or global bindings.
    renderer.keyInput.prependListener("keypress", onKey)

    context.keymap.layer(() => ({
      mode: "global",
      commands: [
        {
          id: "vim.toggle",
          title: "Toggle Vim mode",
          description: "Enable or disable Vim keybindings in the prompt",
          group: "Vim",
          palette: true,
          slash: { name: "vim" },
          run: () => enable(!settings.enabled),
        },
      ],
    }))

    const disposeSlot = options.indicator
      ? context.ui.slot({
          append: "prompt.footer.status",
          render: () => {
            const color = () => {
              const feedback = context.theme.text.feedback
              switch (view.mode) {
                case "normal":
                  return feedback.info.base
                case "insert":
                  return feedback.success.base
                default:
                  return feedback.warning.base
              }
            }
            return (
              <text fg={settings.enabled ? color() : context.theme.text.faint}>
                {settings.enabled ? `${LABELS[view.mode]}${view.pending ? ` ${view.pending}` : ""}` : ""}
              </text>
            )
          },
        })
      : undefined

    return () => {
      clearTimeout(submitCheck)
      renderer.keyInput.off("keypress", onKey)
      disposeSlot?.()
      host.restore()
      host.attach(undefined)
    }
  },
})
