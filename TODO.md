
# Backlog – Refactor Tasks

Do not implement until explicitly requested.

## Done

1. Layout reorder: up and down buttons on each row of the Layouts window.
2. Configurable shell title: `title_side`, `title_color` per role.
3. Configurable shell border: `border_color`, `border_width` per role.
5. Resizable splitter in the reports (state folder) view.
6. Per-shell background color: `bgcolor` per role, with a dot on the tab.
7. Font size control in the reports preview.

## Open

### 4. Prompt dump width should match panel width

When switching between prompt entries in a layout, the rendered prompt dump keeps its original width instead of adapting to the current panel size.
The prompt content should reflow to fill the available width of whichever panel it is displayed in.

Only a `max-width: 100%` on the prompt box is in so far; the reflow on a panel resize is not checked.

### Remember the reports view settings

The splitter position and the font size of a reports panel are lost when the panel is closed.
