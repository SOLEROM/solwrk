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

## Writing

Write for a reader who has not seen the code. Keep each page to one subject, start with
what the thing is, and give the exact command or key. When a behaviour changes in the
code, change its page in the same step.

Back to the [first page](../index.md).
