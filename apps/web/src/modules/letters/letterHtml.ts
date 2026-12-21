export const LETTER_ALLOWED_TAGS = [
  'p',
  'br',
  'strong',
  'b',
  'em',
  'i',
  'u',
  'ul',
  'ol',
  'li',
  'h3',
  'div',
  'blockquote',
] as const;

export const LETTER_ALIGN_CLASSES = new Set([
  'letter-align-left',
  'letter-align-center',
  'letter-align-right',
  'letter-align-justify',
]);

const ALIGN_VALUE_TO_CLASS: Record<string, string> = {
  left: 'letter-align-left',
  center: 'letter-align-center',
  right: 'letter-align-right',
  justify: 'letter-align-justify',
};

const CONTAINS_HTML_PATTERN = /<!--|<\/?[a-zA-Z][^>]*>/;

let domPurifyPromise: Promise<typeof import('dompurify').default> | null = null;

function loadDOMPurify() {
  // Code-split so browsers with native Sanitizer API never download DOMPurify.
  domPurifyPromise ??= import('dompurify').then((mod) => mod.default ?? mod);
  return domPurifyPromise;
}

export function isHtmlLetterBody(body: string): boolean {
  return CONTAINS_HTML_PATTERN.test(body || '');
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function plainTextToLetterHtml(text: string): string {
  const normalized = (text || '').replace(/\r\n?/g, '\n').trim();
  if (!normalized) return '';
  return normalized
    .split(/\n{2,}/)
    .map((paragraph) => `<p>${escapeHtml(paragraph).replace(/\n/g, '<br>')}</p>`)
    .join('');
}

export function hasVisibleLetterText(body: string): boolean {
  if (!body) return false;
  if (!isHtmlLetterBody(body)) return body.trim().length > 0;
  const plain = body
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;|&#xA0;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return plain.length > 0;
}

function filterElementClasses(root: HTMLElement) {
  root.querySelectorAll('[class]').forEach((node) => {
    const safeClasses = Array.from(node.classList).filter((token) =>
      LETTER_ALIGN_CLASSES.has(token),
    );
    if (safeClasses.length > 0) {
      node.setAttribute('class', safeClasses.join(' '));
    } else {
      node.removeAttribute('class');
    }
  });
}

function convertInlineFormattingAndStripAttributes(root: HTMLElement) {
  const nodes = Array.from(root.querySelectorAll('*'));
  for (const el of nodes) {
    const htmlEl = el as HTMLElement;
    const tag = htmlEl.tagName.toLowerCase();

    // Preserve text-align styles/attributes from execCommand or paste as allowlisted classes.
    const alignStyle = htmlEl.style?.textAlign?.toLowerCase();
    const alignAttr = htmlEl.getAttribute('align')?.toLowerCase();
    const alignClass =
      ALIGN_VALUE_TO_CLASS[alignStyle || ''] || ALIGN_VALUE_TO_CLASS[alignAttr || ''];

    // Preserve bold/italic/underline when unwrapping Word/Docs styled spans.
    const isSpanLike = tag === 'span' || tag === 'font';
    const fontWeight = htmlEl.style?.fontWeight?.toLowerCase();
    const isBoldSpan = isSpanLike && (fontWeight === 'bold' || Number(fontWeight) >= 600);
    const isItalicSpan = isSpanLike && htmlEl.style?.fontStyle?.toLowerCase() === 'italic';
    const isUnderlineSpan =
      isSpanLike && htmlEl.style?.textDecoration?.toLowerCase().includes('underline');

    // Keep only allowlisted classes; drop style, align, id, data-*, aria-*, on*, etc.
    const existingSafeClasses = Array.from(htmlEl.classList).filter((token) =>
      LETTER_ALIGN_CLASSES.has(token),
    );
    if (alignClass && !existingSafeClasses.includes(alignClass)) {
      existingSafeClasses.push(alignClass);
    }

    for (const attr of Array.from(htmlEl.attributes)) {
      htmlEl.removeAttribute(attr.name);
    }

    if (existingSafeClasses.length > 0) {
      htmlEl.setAttribute('class', existingSafeClasses.join(' '));
    }

    if (isSpanLike && htmlEl.parentNode) {
      const parent = htmlEl.parentNode;
      let wrapper: Node = document.createDocumentFragment();
      let currentTarget: ParentNode = wrapper as DocumentFragment;
      if (isBoldSpan) {
        const b = document.createElement('strong');
        currentTarget.appendChild(b);
        currentTarget = b;
      }
      if (isItalicSpan) {
        const i = document.createElement('em');
        currentTarget.appendChild(i);
        currentTarget = i;
      }
      if (isUnderlineSpan) {
        const u = document.createElement('u');
        currentTarget.appendChild(u);
        currentTarget = u;
      }
      while (htmlEl.firstChild) {
        currentTarget.appendChild(htmlEl.firstChild);
      }
      parent.replaceChild(wrapper, htmlEl);
    }
  }
}

export function normalizeEditorHtml(root: HTMLElement): string {
  const clone = root.cloneNode(true) as HTMLElement;
  convertInlineFormattingAndStripAttributes(clone);
  // Remove disallowed tags while keeping safe inline text (for browser-generated quirks).
  const allowedSet = new Set<string>(LETTER_ALLOWED_TAGS);
  const walker = Array.from(clone.querySelectorAll('*')).reverse();
  for (const el of walker) {
    const tag = el.tagName.toLowerCase();
    if (!allowedSet.has(tag) && el.parentNode) {
      const frag = document.createDocumentFragment();
      while (el.firstChild) frag.appendChild(el.firstChild);
      el.parentNode.replaceChild(frag, el);
    }
  }
  filterElementClasses(clone);
  const html = clone.innerHTML.trim();
  return hasVisibleLetterText(html) ? html : '';
}

export async function safeSetLetterHtml(el: HTMLElement, rawBody: string): Promise<void> {
  const html = isHtmlLetterBody(rawBody) ? rawBody : plainTextToLetterHtml(rawBody);
  if (!html) {
    el.textContent = '';
    return;
  }

  const elements = [...LETTER_ALLOWED_TAGS];
  const attributes = ['class'];

  if ('setHTML' in Element.prototype) {
    (el as HTMLElement & { setHTML: (input: string, opts: unknown) => void }).setHTML(html, {
      sanitizer: { elements, attributes },
    });
  } else {
    const DOMPurify = await loadDOMPurify();
    el.innerHTML = DOMPurify.sanitize(html, {
      ALLOWED_TAGS: [...elements, '#text'],
      ALLOWED_ATTR: attributes,
      ALLOW_ARIA_ATTR: false,
      ALLOW_DATA_ATTR: false,
      KEEP_CONTENT: false,
    });
  }

  filterElementClasses(el);
}

export async function sanitizePastedHtml(rawHtml: string): Promise<string> {
  const parser = new DOMParser();
  const doc = parser.parseFromString(rawHtml, 'text/html');
  // Remove dangerous blocks immediately before unwrapping span/font nodes.
  doc.body
    .querySelectorAll('script, style, iframe, object, embed, svg, math, noscript, template')
    .forEach((node) => node.remove());
  convertInlineFormattingAndStripAttributes(doc.body);

  const staging = document.createElement('div');
  await safeSetLetterHtml(staging, doc.body.innerHTML);
  return normalizeEditorHtml(staging);
}
