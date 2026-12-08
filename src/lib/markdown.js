'use strict';
const { marked } = require('marked');
const sanitizeHtml = require('sanitize-html');

marked.setOptions({ gfm: true, breaks: false });

// Markdown -> sanitised HTML. Used for admin-authored pages and member posts alike;
// raw HTML in input is stripped, links are forced to safe schemes.
function renderMarkdown(src) {
  const html = marked.parse(String(src || ''));
  return sanitizeHtml(html, {
    allowedTags: ['h2', 'h3', 'h4', 'p', 'a', 'ul', 'ol', 'li', 'strong', 'em', 'code', 'pre', 'blockquote',
      'hr', 'br', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'del', 'sup', 'sub'],
    allowedAttributes: { a: ['href', 'title', 'rel', 'target'] },
    allowedSchemes: ['http', 'https', 'mailto'],
    transformTags: {
      a: (tag, attribs) => ({ tagName: 'a', attribs: { ...attribs, rel: 'noopener noreferrer nofollow' } }),
      h1: 'h2',
    },
  });
}

module.exports = { renderMarkdown };
