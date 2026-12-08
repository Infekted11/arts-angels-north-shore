(() => {
  function safeURL(value) {
    if (typeof value !== 'string' || !/^https?:\/\//i.test(value) || /[\s<>"`\\\u0000-\u001f\u007f]/.test(value) || /%(?![\da-f]{2})/i.test(value)) return null;
    try {
      const url = new URL(value);
      return ['http:', 'https:'].includes(url.protocol) && url.hostname ? value : null;
    } catch { return null; }
  }
  const fallback = url => new URL(url).hostname.replace(/^www\./i, '');
  function parse(event) {
    const source = typeof event.descriptionSource === 'string' ? event.descriptionSource : event.description || '';
    // Parse in an inert document. Only text and validated destinations leave it.
    const parser = new DOMParser();
    const html = value => parser.parseFromString('<!doctype html><html><body>' + value + '</body></html>', 'text/html');
    const parts = [];
    const text = value => {
      value = value.replace(/\[(?:volunteer|meeting|canceled|postponed)\]/gi, '');
      if (!value) return;
      if (parts.at(-1)?.text !== undefined) parts.at(-1).text += value;
      else parts.push({text:value});
    };
    const newline = () => { if (parts.length && !parts.at(-1).text?.endsWith('\n')) text('\n'); };
    function walk(node) {
      if (node.nodeType === 3) { text(node.textContent); return; }
      if (node.nodeType !== 1) return;
      if (/^(SCRIPT|STYLE|IFRAME|OBJECT|TEMPLATE|NOSCRIPT|SVG|MATH)$/.test(node.tagName)) return;
      if (node.tagName === 'BR') { text('\n'); return; }
      const block = /^(P|DIV|LI|UL|OL|H[1-6]|BLOCKQUOTE)$/.test(node.tagName);
      if (block) newline();
      if (node.tagName === 'A' && safeURL(node.getAttribute('href'))) {
        parts.push({url:node.getAttribute('href'),label:node.textContent.replace(/\[(?:volunteer|meeting|canceled|postponed)\]/gi,'').trim()});
      } else for (const child of node.childNodes) walk(child);
      if (block) newline();
    }
    if (/<\/?[a-z][^>]*>|<!--/i.test(source)) {
      for (const child of html(source).body.childNodes) walk(child);
    } else {
      // Plain URL query names such as &copy= must not become HTML entities.
      text(source.replace(/&(?:#[0-9]+|#x[\da-f]+|[a-z][a-z\d]*);/gi, entity => html(entity).body.textContent));
    }
    const tokens = [], seen = new Set();
    const add = (url, label) => {
      if (seen.has(url)) return;
      seen.add(url);
      tokens.push({url,label:label && !/^https?:\/\//i.test(label) ? label : fallback(url)});
    };
    for (const part of parts) {
      if (part.url) { add(part.url,part.label); continue; }
      part.text = part.text.replace(/\[(?:volunteer|meeting|canceled|postponed)\]/gi,'');
      let cursor = 0;
      for (const match of part.text.matchAll(/https?:\/\/[^\s<>"`]+/gi)) {
        const url = match[0];
        if (!safeURL(url)) continue;
        let before = part.text.slice(cursor,match.index);
        const prefix = before.match(/(?:^|\n)([^\n:]{1,48}):[ \t]*$/);
        if (prefix) before = before.slice(0,prefix.index) + (prefix[0].startsWith('\n') ? '\n' : '');
        if (before) tokens.push({text:before});
        add(url,prefix?.[1].trim());
        cursor = match.index + url.length;
      }
      const tail = part.text.slice(cursor);
      if (tail) tokens.push({text:tail});
    }
    // Keep meaningful whitespace and line breaks, without empty outer lines.
    if (tokens[0]?.text !== undefined) tokens[0].text = tokens[0].text.trimStart();
    if (tokens.at(-1)?.text !== undefined) tokens.at(-1).text = tokens.at(-1).text.trimEnd();
    return tokens.filter(token=>token.url || token.text);
  }
  function render(container, event, {linksOnly = false} = {}) {
    container.replaceChildren();
    container.classList.add('event-description');
    const tokens = parse(event).filter(token => !linksOnly || token.url);
    for (const token of tokens) {
      if (token.text !== undefined) container.append(document.createTextNode(token.text));
      else {
        const button = document.createElement('a');
        button.className = 'event-description-link';
        button.textContent = token.label;
        button.setAttribute('href',token.url);
        button.target = '_blank';
        button.rel = 'noopener';
        container.append(button);
      }
    }
    return tokens;
  }
  window.artsEventDescription = {parse, render, safeURL};
})();
