# opencode-vim-plugin

Vim modes and motions for the OpenCode V2 prompt. TUI plugin.

## Install

Clone the repo, then add it to `~/.config/opencode/cli.json`:

```json
{
  "plugins": ["/path/to/opencode-vim-plugin"]
}
```

To set options, use the object form:

```json
{
  "plugins": [
    {
      "package": "/path/to/opencode-vim-plugin",
      "options": { "initialMode": "normal", "systemClipboard": true }
    }
  ]
}
```

| Option            | Default                                   | Description                                                      |
| ----------------- | ----------------------------------------- | ---------------------------------------------------------------- |
| `initialMode`     | `"insert"`                                | Mode for a new prompt and after each sent message.               |
| `systemClipboard` | `false`                                   | Mirror the unnamed register to the system clipboard.             |
| `indicator`       | `true`                                    | Show the mode and pending keys in the prompt footer.             |
| `cursor`          | `{ "normal": "block", "insert": "line" }` | Cursor shape per mode: `block`, `line` or `underline`.           |

Toggle the plugin with `/vim` or **Toggle Vim mode** in the command palette. The choice persists across restarts.

## Keys

- **Modes:** Insert, Normal, Visual (`v`), Visual Line (`V`). Leave Insert or Visual with `Esc` or `ctrl+[`.
- **Motions** (take a count): `h j k l`, arrows, `w W b B e E ge gE`, `0 ^ $ g_ |`, `gg G`, `{ }`, `%`,
  `f F t T` with `; ,`.
- **Operators:** `d c y g~ gu gU`, combined with a motion or text object, or doubled for whole lines (`dd`, `guu`, ...).
- **Text objects:** `iw aw iW aW`, quotes (`i"`, `i'`, ``i` ``), brackets (`i( i[ i{ i<`, with `b`/`B` aliases), each with `a` variants.
- **Commands:** `i a I A o O`, `x X`, `s S`, `D C Y`, `p P`, `r{char}`, `J`, `~`, `u`, `ctrl+r`, `.`.
- **Visual mode:** motions and text objects extend the selection; `o` swaps its ends; `d x c s y p J r ~ u U` act on it;
  `D X C S Y` act on whole lines; `I` and `A` insert at its start or end.
- **Registers:** `"a`-`"z` (uppercase appends), `"0`, `"_`, and `"+` / `"*` for the system clipboard
  (`pbcopy`/`pbpaste`, `wl-copy`, `xclip`, `xsel` or `clip`; OSC 52 as a copy fallback).

### Chat

In Normal and Visual mode, inside a session:

- **Scroll:** `ctrl+e` / `ctrl+y` one line, `ctrl+d` / `ctrl+u` half a page, `ctrl+f` / `ctrl+b` a page (all take a
  count). `ctrl+d` / `ctrl+u` also scroll in Insert mode. The prompt cursor and selection stay put.
- **Search:** `/` opens OpenCode's **Find in session** bar. Press `Enter` to confirm, then `n` / `N` (or `ctrl+n` /
  `ctrl+p`) jump between matches. `Enter` on an empty query repeats the last search; `Esc` closes the bar. This needs the
  experimental Find in session feature, which you can turn on under **Experiments** in settings.

## Interaction with OpenCode

- `Enter` submits from every mode. `Tab`, other `ctrl`/`alt` chords and the leader key go to OpenCode.
- The exceptions are the scroll keys and `ctrl+r`, which override OpenCode's bindings in Normal and Visual mode
  (so `ctrl+d` no longer exits there). While browsing search matches, `ctrl+p` moves to the previous match instead of
  opening the command palette.
- In Normal mode, `Esc` with nothing pending passes through, so OpenCode's interrupt still works.
- `↑` on the first line and `↓` on the last go to OpenCode's prompt history.
- Vim keys apply only to the main prompt, not to dialogs, the command palette or question forms.
- Edits touch only the changed text, so file and paste chips elsewhere in the prompt are kept.

## Development

```sh
bun install
bun run typecheck
```

`src/vim/` is the engine, which works on plain strings with no OpenTUI dependency. `src/editor.ts` adapts it to the
prompt textarea, `src/search.ts` adds search on top of OpenCode's find bar, and `src/tui.tsx` is the plugin entry.

## License

[MIT](LICENSE)
