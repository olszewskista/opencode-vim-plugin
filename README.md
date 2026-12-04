# opencode-vim-plugin

Vim modes and motions for the OpenCode V2 prompt input. This is a TUI-only plugin (it exports `./tui`).

## Install

Add the plugin to `~/.config/opencode/cli.json`. A local checkout works as a path:

```json
{
  "plugins": ["/path/to/opencode-vim-plugin"]
}
```

Pass options with the object form:

```json
{
  "plugins": [
    {
      "package": "/path/to/opencode-vim-plugin",
      "options": {
        "initialMode": "insert",
        "systemClipboard": false,
        "indicator": true,
        "cursor": { "normal": "block", "insert": "line" }
      }
    }
  ]
}
```

| Option            | Default                                 | Description                                                              |
| ----------------- | --------------------------------------- | ------------------------------------------------------------------------ |
| `initialMode`     | `"insert"`                              | Mode for a fresh prompt and after each submitted message.                |
| `systemClipboard` | `false`                                 | Mirror the unnamed register to the system clipboard (`unnamedplus`).     |
| `indicator`       | `true`                                  | Show the mode and pending keys in the prompt footer.                     |
| `cursor`          | `{ "normal": "block", "insert": "line" }` | Cursor shape per mode: `block`, `line` or `underline`.                 |

Turn the plugin on or off with `/vim` or **Toggle Vim mode** in the command palette (`ctrl+p`). The setting is kept
across restarts.

Don't enable it alongside another Vim plugin for the prompt, such as `vimcode`. Both would intercept the same keys.

## Supported keys

**Modes:** Insert, Normal, Visual (`v`), Visual Line (`V`). Press `Esc` (or `ctrl+[`) to leave Insert or Visual mode.

**Motions** (all take a count): `h` `j` `k` `l`, arrow keys, `w` `W` `b` `B` `e` `E` `ge` `gE`, `0` `^` `$` `g_` `|`,
`gg` `G`, `{` `}`, `%`, `f` `F` `t` `T` with `;` and `,`.

**Operators:** `d`, `c`, `y`, `g~`, `gu`, `gU`. Each combines with a motion or text object, or doubles for whole lines
(`dd`, `cc`, `yy`, `g~~`, `guu`, `gUU`).

**Text objects:** `iw` `aw` `iW` `aW`, `i"` `a"` `i'` `a'` ``i` `` ``a` ``, `i(` `a(` `ib` `ab`, `i[` `a[`, `i{` `a{`
`iB` `aB`, `i<` `a<`.

**Commands:** `i` `a` `I` `A` `o` `O`, `x` `X`, `s` `S`, `D` `C` `Y`, `p` `P`, `r{char}`, `J`, `~`, `u`, `ctrl+r`, `.`.

**Visual mode:** motions and text objects extend the selection. `o` swaps its ends. `d` `x` `c` `s` `y` `p` `J` `r`
`~` `u` `U` act on it. `D` `X` `C` `S` `Y` act on whole lines. `I` and `A` insert at its start or end.

**Scrolling the chat** (Normal and Visual mode, in a session; all take a count): `ctrl+e` / `ctrl+y` scroll one line
down / up, `ctrl+d` / `ctrl+u` half a page, `ctrl+f` / `ctrl+b` a page. They run OpenCode's own message-scroll commands,
and the prompt cursor, mode and selection don't change. Jump to the first or last message with OpenCode's `ctrl+g` /
`ctrl+alt+g`. `ctrl+d` / `ctrl+u` also scroll half a page in Insert mode (without a count).

**Searching the chat** (Normal mode, in a session): `/` opens OpenCode's **Find in session** bar. Type the query (matches
are highlighted as you type) and press `Enter` to confirm it. Then `n` / `ctrl+n` jump to the next match and `N` /
`ctrl+p` to the previous one; both take a count. `/` starts a new query, `Enter` with an empty query repeats the last
one, and `Esc` closes the bar and returns to the prompt in Normal mode. While browsing, other printable keys are ignored,
so they can't change the query. The arrow keys and `shift+enter` keep their find-bar meaning. Find in session is an
experimental OpenCode feature: turn it on under **Experiments** in the settings. Until then, `/` shows a hint. The same
keys apply when the bar is opened with OpenCode's own `<leader>f`.

**Registers:** `"a`–`"z` (uppercase appends), `"0` (last yank), `"_` (black hole), and `"+` / `"*` (system clipboard
via `pbcopy`/`pbpaste`, `wl-copy`, `xclip`, `xsel` or `clip`, with an OSC 52 fallback for copying).

## Interaction with OpenCode

- `Enter` still submits from every mode, and `Tab`, `ctrl`/`alt` chords and the leader key go to OpenCode unchanged.
  The exceptions are `ctrl+r` and the scroll keys (`ctrl+e/y/d/u/f/b`) in Normal and Visual mode, which override
  OpenCode's bindings there (for example `ctrl+d` no longer exits). `ctrl+d` / `ctrl+u` override them in Insert mode
  too. The other scroll keys in Insert mode, and all of them outside a session, keep their OpenCode meaning.
- While you browse search matches, `ctrl+n` and `ctrl+p` move between matches, so `ctrl+p` doesn't open the command
  palette until the find bar is closed.
- In Normal mode, `Esc` with no pending keys passes through, so OpenCode's interrupt still works.
- `↑` on the first line and `↓` on the last line pass through to OpenCode's prompt history.
- With the autocomplete popup open, `Esc` closes it and switches to Normal mode.
- Dialogs, the command palette and question forms aren't affected. Vim keys apply only to the main prompt.
- Edits change only the affected span of text, so file and paste chips elsewhere in the prompt are kept.

## Development

```sh
bun install
bun run typecheck
```

`src/vim/` holds the engine. It has no OpenTUI dependency and works on plain strings. `src/editor.ts` adapts it to the
prompt textarea, `src/search.ts` adds `/` and `n`/`N` on top of OpenCode's find bar, and `src/tui.tsx` is the plugin
entry.
