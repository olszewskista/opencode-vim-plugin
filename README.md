# Vim mode for OpenCode

Edit prompts with Vim keybindings in the [OpenCode](https://opencode.ai/) V2 terminal UI.
Change a word with `ciw`, select a line with `V`, or repeat an edit with `.`.
Scroll back through the conversation without moving your prompt cursor or losing your selection.

![Changing both instances of v1 to v2 in an OpenCode prompt with ciw and dot repeat](docs/prompt.gif)

## Install

Install the plugin directly from GitHub with the OpenCode CLI:

```sh
opencode plugin add github:olszewskista/opencode-vim-plugin
```

Restart OpenCode. The prompt starts in **Insert** mode. Press `Esc` to switch to **Normal** mode
and look for `NORMAL` in the prompt footer. Press `i` to type again.

To toggle Vim mode, type `/vim` in Insert mode or choose **Toggle Vim mode** in the command palette.
OpenCode remembers your choice across restarts.

## Try it

Type `Check v1 routes against the v1 schema.` into an empty prompt. Before sending it:

1. Press `Esc`, then `0w` to move to the first `v1`.
2. Type `ciw`, then `v2`, then press `Esc` to finish the change.
3. Press `4w` to reach the second `v1`, then `.` to repeat the change.

The prompt now reads `Check v2 routes against the v2 schema.` Press `u` to undo the last change
or `Enter` to send the prompt.

## Vim keybindings

### Edit the prompt

| Action | Keys |
| --- | --- |
| Return to Normal mode | `Esc` or `Ctrl+[` |
| Insert or append | `i` `a` `I` `A` `o` `O` |
| Select characters or lines | `v` or `V` |
| Move by character or line | `h` `j` `k` `l` or arrow keys |
| Move by word | `w` `W` `b` `B` `e` `E` `ge` `gE` |
| Move within a line | `0` `^` `$` `g_` `\|` |
| Jump by prompt, paragraph or matching bracket | `gg` `G` `{` `}` `%` |
| Find a character and repeat the search | `f` `F` `t` `T`, then `;` or `,` |
| Delete, change or yank | `d` `c` `y` |
| Toggle case, lowercase or uppercase | `g~` `gu` `gU` |
| Edit characters or lines | `x` `X` `s` `S` `D` `C` `Y` `r{char}` `J` `~` |
| Paste after or before the cursor | `p` `P` |
| Undo, redo or repeat the last change | `u` `Ctrl+r` `.` |

Combine an operator with a motion or text object. For example, `d2w` deletes two words,
`ci"` changes the text inside double quotes and `ya(` copies a pair of parentheses and their contents.
Use `dd`, `yy` or `guu` to act on a whole line.

**Text objects:** Use `i` for inside or `a` for around. Supported objects include words `w` and `W`,
quotes `` ` `` `'` `"`, and brackets `(` `[` `{` `<`. Use `b` for parentheses and `B` for braces.

**Visual mode:** Motions and text objects extend the selection. Press `o` to swap ends.
Use `d x c s y p J r ~ u U` on the selection, `D X C S Y` on whole lines, or `I` and `A` to insert at either end.

**Registers:** Use `"a` through `"z` for named registers, uppercase to append, `"0` for the last yank
and `"_` to discard a change. Use `"+` or `"*` for the system clipboard. For example, `"+yiw` copies
the current word and `"+p` pastes from the clipboard.

### Scroll and search the conversation

In a session, use these keys in Normal or Visual mode. Scroll commands accept counts.

| Distance | Down | Up |
| --- | --- | --- |
| One line | `Ctrl+e` | `Ctrl+y` |
| Half a page, also in Insert mode | `Ctrl+d` | `Ctrl+u` |
| One page | `Ctrl+f` | `Ctrl+b` |

To search, enable **Find in session** under **Settings > Experiments** in OpenCode.
Press `/` in Normal or Visual mode, type a query and press `Enter`. While the search bar is open:

- `n` or `Ctrl+n` goes to the next match. `N` or `Ctrl+p` goes to the previous one.
- `/` starts a new query. Press `Enter` with an empty query to repeat the last search.
- `Esc` closes the search bar and returns to the prompt.

## Configuration

The install command adds the plugin to `~/.config/opencode/cli.json`. To customize it, replace
the plugin string in your existing `plugins` list with an object. For example, to start in Normal
mode and use the system clipboard:

```json
{
  "plugins": [
    {
      "package": "github:olszewskista/opencode-vim-plugin",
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

Clipboard access uses `pbcopy` and `pbpaste` on macOS, `wl-copy` and `wl-paste`, `xclip` or `xsel` on
Linux, and `clip` and PowerShell on Windows. If copying fails, the plugin tries OSC 52.

## Interaction with OpenCode

- `Enter` submits the prompt from any mode. `Tab` and the leader key go to OpenCode.
- In a session, `Ctrl+d` scrolls instead of exiting. While browsing matches, `Ctrl+p` goes to the
  previous match instead of opening the command palette.
- In Normal mode, `Ctrl+r` redoes the last undone edit. Other unhandled `Ctrl` and `Alt` shortcuts go to OpenCode.
- In Normal mode, `Esc` with nothing pending passes through, so OpenCode's interrupt still works.
- `↑` on the first line and `↓` on the last go to OpenCode's prompt history.
- Vim keys apply only to the main prompt, not to dialogs, the command palette or question forms.
- Edits touch only the changed text, so file and paste chips elsewhere in the prompt are kept.

## Development

To load a local checkout, clone this repository and use its absolute path instead of
`github:olszewskista/opencode-vim-plugin` in `~/.config/opencode/cli.json`.

```sh
bun install
bun run typecheck
```

`src/vim/` is the engine, which works on plain strings with no OpenTUI dependency. `src/editor.ts` adapts it to the
prompt textarea, `src/search.ts` adds search on top of OpenCode's find bar, and `src/tui.tsx` is the plugin entry.

## License

[MIT](LICENSE)
