# Editing this manual

The pages of this manual are Markdown files in the `help/` folder of solWrk. The Help
view reads them from disk every time it is opened, so a change needs no build and no
restart: save the file, then open Help again.

## Layout

```
help/
  index.md               the first page
  getting-started.md
  guide/                 how things work
  reference/             things to look up
  skills/                one page per shipped skill
```

## Rules for a page

- The file name ends in `.md` and uses only letters, digits, `-` and `_`. The same holds
  for folder names. Other files are not listed.
- The first `# heading` is the page's title in the tree. Without one, the file name is
  used.
- Folders may be nested three levels deep.
- A page may be at most 256 kB.

## Order in the tree

In each folder: `index.md` first, then `getting-started.md`, then the other pages by
file name, then the sub-folders by name. The **previous** and **next** buttons under a
page follow the same order.

## Links

- A link to another page is relative to the page that holds it, for example
  `../guide/board.md` from a page in `reference/`. It opens in place.
- A link that starts with `http://` or `https://` opens in a new browser tab.
- Any other link, and a link to a page that does not exist, is shown greyed and does
  nothing. The test suite fails when a page links to a page that does not exist.
- Images, scripts and raw styling are removed when a page is rendered.

## Drawings

Images and raw HTML are removed, so a picture cannot be put into a page as a file. Two
kinds of fenced block are drawn by the Help view instead of being shown as code.

A `keyboard` block draws a keyboard with some keys marked, and lists under it what each
marked key does:

````
```keyboard
title: The default shortcuts: hold Ctrl and Shift
hold: Ctrl+Shift
K: Command palette
ArrowLeft: Previous panel
```
````

- `title` is the caption. `hold` names the modifiers that are held (`Ctrl`, `Alt`,
  `Shift`, `Meta`, joined by `+`); `hold: none`, or no such line, draws no held key.
- Every other line is a key, a colon, and what the key does. Keys are named as in a
  shortcut: a letter, a digit, `ArrowLeft`, `Enter`, `Slash` and so on.
- A line that cannot be read is named under the drawing.
- Read as plain Markdown (outside the cockpit) the block is this list, which still says
  what the drawing says.

The test suite reads the `keyboard` blocks of `guide/shortcuts.md` that hold a modifier
and fails when they differ from the default shortcuts in `shared/src/shortcuts.ts`: every
default must be drawn, under the title of its command.

A `shortcuts` block is replaced by the shortcuts in force in the cockpit: a table of every
command, and keyboards when they differ from the defaults. The text inside the block is
shown only outside the cockpit.

## Writing

Write for a reader who has not seen the code. Keep each page to one subject, start with
what the thing is, and give the exact command or key. When a behaviour changes in the
code, change its page in the same step.

Back to the [first page](../index.md).
