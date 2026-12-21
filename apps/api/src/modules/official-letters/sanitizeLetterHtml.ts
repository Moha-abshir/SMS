const ALLOWED_TAGS = new Set([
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
]);

const ALLOWED_ALIGN_CLASSES = new Set([
  'letter-align-left',
  'letter-align-center',
  'letter-align-right',
  'letter-align-justify',
]);

const DANGEROUS_BLOCK_PATTERN =
  /<(script|style|iframe|object|embed|svg|math|noscript|template|head)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;

const DANGEROUS_UNCLOSED_PATTERN =
  /<(script|style|iframe|object|embed|svg|math|noscript|template|head)\b[\s\S]*$/gi;

const HTML_COMMENT_PATTERN = /<!--[\s\S]*?-->/g;
const TAG_PATTERN = /<\/?([a-zA-Z][a-zA-Z0-9-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/g;
const CLASS_ATTR_PATTERN = /(?:^|\s)class\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i;
const CONTAINS_HTML_PATTERN = /<!--|<\/?[a-zA-Z][^>]*>/;

function filterAllowedClasses(attrs: string): string {
  const match = CLASS_ATTR_PATTERN.exec(attrs);
  if (!match) return '';
  const rawClass = match[1] ?? match[2] ?? match[3] ?? '';
  const tokens = rawClass
    .split(/\s+/)
    .filter((token) => ALLOWED_ALIGN_CLASSES.has(token));
  return [...new Set(tokens)].join(' ');
}

export function sanitizeLetterBody(raw: string): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';

  // Preserve legacy plain-text letters untouched when no HTML tags/comments exist.
  if (!CONTAINS_HTML_PATTERN.test(trimmed)) {
    return trimmed;
  }

  let output = trimmed;

  // Strip comments and dangerous block elements (repeat until stable against nested tricks).
  let prev = '';
  while (output !== prev) {
    prev = output;
    output = output
      .replace(HTML_COMMENT_PATTERN, '')
      .replace(DANGEROUS_BLOCK_PATTERN, '');
  }
  output = output.replace(DANGEROUS_UNCLOSED_PATTERN, '');

  // Strip disallowed tags and all attributes except allowlisted alignment classes.
  output = output.replace(TAG_PATTERN, (fullMatch, rawTag: string, rawAttrs: string) => {
    const tag = rawTag.toLowerCase();
    if (!ALLOWED_TAGS.has(tag)) return '';
    const isClosing = fullMatch.startsWith('</');
    if (tag === 'br') return isClosing ? '' : '<br>';
    if (isClosing) return `</${tag}>`;
    const safeClass = filterAllowedClasses(rawAttrs || '');
    return safeClass ? `<${tag} class="${safeClass}">` : `<${tag}>`;
  });

  return output.trim();
}

export function hasLetterBodyText(raw: string): boolean {
  const sanitized = sanitizeLetterBody(raw);
  if (!sanitized) return false;
  const plainText = sanitized
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;|&#xA0;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return plainText.length > 0;
}
