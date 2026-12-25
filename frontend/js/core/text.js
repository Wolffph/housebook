/** Text helpers: matching keywords against merchant names, HTML escaping and the Markdown of AI answers. */

/** A keyword matches if a word in the merchant name starts with it; alternatives with | or comma */
export const nameHits = (pattern, name) => {
  const words = (name || '').toLowerCase().split(/[\s.,/&*+-]+/);
  return (pattern || '').split(/[|,]/).some(alternative => {
    const need = alternative.toLowerCase().split(/\s+/).filter(Boolean);
    return need.length && need.every(n => words.some(w => w.startsWith(n)));
  });
};
/** Escape for HTML text and attribute values */
export const esc = s =>
  String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const capitalise = t => t.charAt(0).toUpperCase() + t.slice(1);
/** “a”, “a and b”, “a, b and c” */
export const joinWithAnd = a => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);
/** AI answer as HTML: paragraphs, lists and bold from Markdown */
export function markdownToHtml(source) {
  const lines = esc(source)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .split(/\n+/)
    .map(line => line.trim())
    .filter(Boolean);
  let html = '';
  let isInList = false;
  lines.forEach((line, i) => {
    const item = line.match(/^([-•*]|\d+\.)\s+(.*)/);
    if (item) {
      if (!isInList) html += '<ul>';
      html += `<li>${item[2]}</li>`;
    } else {
      if (isInList) html += '</ul>';
      html += `<p${i === 0 ? ' class="first"' : ''}>${line.replace(/^#+\s*/, '')}</p>`;
    }
    isInList = !!item;
  });
  return html + (isInList ? '</ul>' : '');
}
export const NUMBER_WORDS = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
