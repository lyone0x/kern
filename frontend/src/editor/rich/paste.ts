import DOMPurify from 'dompurify'

// Keep semantic markup for the schema parser, not the source page's chrome,
// event handlers, classes or styles. Preserve meaningful inline formatting.
export function cleanClipboardHTML(html: string) {
  const body = DOMPurify.sanitize(html, { RETURN_DOM: true, ALLOWED_TAGS: [
    'p','div','span','br','h1','h2','h3','h4','h5','h6','b','strong','i','em','s','del','code','pre',
    'blockquote','ol','ul','li','table','thead','tbody','tr','th','td','a','img','hr','input',
  ], ALLOWED_ATTR: ['href','src','alt','title','start','type','checked','style','data-pm-slice','data-kern-math'], ALLOW_DATA_ATTR: false })
  for (const el of body.querySelectorAll<HTMLElement>('[style]')) {
    const { fontWeight, fontStyle, textDecorationLine, textAlign } = el.style
    el.removeAttribute('style')
    if (el.matches('td,th') && ['left','center','right'].includes(textAlign)) el.style.textAlign = textAlign
    // Google Docs wraps a whole selection with b + font-weight:normal.
    if (el.matches('b,strong') && (fontWeight === 'normal' || fontWeight === '400')) { el.replaceWith(...el.childNodes); continue }
    if (!el.matches('span')) continue
    for (const [tag, keep] of [['strong', fontWeight === 'bold' || Number(fontWeight) >= 600], ['em', fontStyle === 'italic'], ['del', textDecorationLine.includes('line-through')]] as const) {
      if (keep) { const mark = document.createElement(tag); mark.append(...el.childNodes); el.append(mark) }
    }
  }
  return body.innerHTML
}
