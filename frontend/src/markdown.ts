// Markdown to sanitized HTML. Project files render fully inert; manual pages keep their
// links, rewritten so that a link can only open another manual page or an http(s) address.
import DOMPurify from 'dompurify';
import { marked } from 'marked';
import { BLOCK_LANGS, drawBlock, type BlockContext } from './helpblocks.js';

const FORBID_TAGS = ['img', 'picture', 'video', 'audio', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'style', 'svg', 'math', 'link', 'base'];
const FORBID_ATTR = ['src', 'srcset', 'style', 'action', 'formaction', 'xlink:href', 'target', 'class', 'id', 'name'];

/** Markdown to inert HTML: no scripts, no styles, no images, and links that go nowhere. */
export function renderMarkdown(text: string): string {
  const html = marked.parse(text, { async: false, gfm: true });
  return DOMPurify.sanitize(html, { FORBID_TAGS, FORBID_ATTR: [...FORBID_ATTR, 'href'], ALLOW_DATA_ATTR: false });
}

/** `guide/a.md` + `../reference/b.md#x` gives `reference/b.md`; null if it leaves the manual. */
export function resolveHelpLink(from: string, href: string): string | null {
  const parts = from.split('/').slice(0, -1);
  for (const seg of href.split('#')[0].split('?')[0].split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (parts.length === 0) return null;
      parts.pop();
    } else parts.push(seg);
  }
  return parts.length > 0 ? parts.join('/') : null;
}

const MARK = '@@solwrk-drawn-block:';

/**
 * A manual page as HTML. A link to another page loses its `href` and carries the page in
 * `data-doc` (the Help view opens it in place); an http(s) link opens in a new tab; any
 * other link is made inert.
 */
export function renderHelp(text: string, path: string, known: ReadonlySet<string>, context?: BlockContext): string {
  // A fenced block in one of the drawn languages (```keyboard) is not shown as code: its
  // text is set aside here and a mark put in its place, and after the page was sanitized
  // the mark is replaced by a drawing made from that text. No HTML of the page is trusted
  // for it: the drawing is built node by node, with the text as text.
  const drawn: { lang: string; text: string }[] = [];
  const tokens = marked.lexer(text, { gfm: true });
  marked.walkTokens(tokens, (token) => {
    if (token.type !== 'code' || !BLOCK_LANGS.includes((token as { lang?: string }).lang ?? '')) return;
    const code = token as { lang: string; text: string };
    drawn.push({ lang: code.lang, text: code.text });
    code.lang = '';
    code.text = `${MARK}${drawn.length - 1}`;
  });
  const html = marked.parser(tokens, { gfm: true });
  const clean = DOMPurify.sanitize(html, { FORBID_TAGS, FORBID_ATTR, ALLOW_DATA_ATTR: false });
  const box = document.createElement('template');
  box.innerHTML = clean;
  for (const pre of Array.from(box.content.querySelectorAll('pre'))) {
    const found = new RegExp(`^${MARK}(\\d+)\\s*$`).exec(pre.textContent ?? '');
    const block = found ? drawn[Number(found[1])] : undefined;
    if (block) pre.replaceWith(drawBlock(block.lang, block.text, context));
  }
  for (const a of Array.from(box.content.querySelectorAll('a'))) {
    const href = a.getAttribute('href') ?? '';
    a.removeAttribute('href');
    if (/^https?:\/\//i.test(href)) {
      a.setAttribute('href', href);
      a.setAttribute('target', '_blank');
      a.setAttribute('rel', 'noopener noreferrer');
      continue;
    }
    const target = /^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('#') ? null : resolveHelpLink(path, href);
    if (target && known.has(target)) {
      a.setAttribute('data-doc', target);
      a.setAttribute('role', 'link');
      a.setAttribute('tabindex', '0');
    } else {
      a.setAttribute('data-dead', '');
      a.setAttribute('title', 'This link does not lead to a manual page.');
    }
  }
  return box.innerHTML;
}
