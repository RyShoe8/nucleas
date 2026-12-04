import sanitizeHtml from 'sanitize-html';

/** Turns a Gmail API message (format=full) into the fields Nucleas stores. Pure: no network, no database. */

export interface GmailPart {
  mimeType?: string;
  filename?: string;
  headers?: { name: string; value: string }[];
  body?: { size?: number; data?: string; attachmentId?: string };
  parts?: GmailPart[];
}
export interface GmailMessage {
  id: string;
  threadId: string;
  labelIds?: string[];
  snippet?: string;
  internalDate?: string;
  historyId?: string;
  payload?: GmailPart;
}
export interface MailAddress { name: string; email: string }
export interface ParsedAttachment { filename: string; mimeType: string; size: number; attachmentId: string; inline: boolean; contentId?: string }
export interface ParsedMessage {
  gmailId: string;
  threadId: string;
  internalDate: Date;
  from: MailAddress;
  to: MailAddress[];
  cc: MailAddress[];
  replyTo?: string;
  subject: string;
  snippet: string;
  bodyText: string;
  bodyHtml: string;
  bodyFormatVersion?: number;
  messageIdHeader?: string;
  referencesHeader?: string;
  inReplyToHeader?: string;
  labels: string[];
  unread: boolean;
  starred: boolean;
  inInbox: boolean;
  sent: boolean;
  trashed: boolean;
  attachments: ParsedAttachment[];
  /** What the receiving server concluded about who really sent it. */
  auth: { spf: string; dkim: string; dmarc: string };
  /** Sent to many people: a List-Unsubscribe header, bulk/list precedence, or an automatic sender. */
  bulk: boolean;
  returnPath?: string;
}

export const decodeBase64Url = (data: string) => Buffer.from(data.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');

/** RFC 2047 encoded words ("=?UTF-8?B?...?=") in a header value. */
export function decodeMimeWords(value: string): string {
  return value
    .replace(/\?=\s+=\?/g, '?==?')
    .replace(/=\?([^?]+)\?([bBqQ])\?([^?]*)\?=/g, (_m, charset: string, enc: string, text: string) => {
      try {
        const bytes = enc.toUpperCase() === 'B'
          ? Buffer.from(text, 'base64')
          : Buffer.from(text.replace(/_/g, ' ').replace(/=([0-9A-Fa-f]{2})/g, (_x, h: string) => String.fromCharCode(parseInt(h, 16))), 'latin1');
        return new TextDecoder(/^(?:utf-?8|us-ascii)$/i.test(charset) ? 'utf-8' : charset.toLowerCase()).decode(bytes);
      } catch {
        return text;
      }
    });
}

/** "Jane Doe <jane@x.com>, bob@y.com, \"Smith, Al\" <al@z.com>" → addresses. Commas inside quotes do not split. */
export function parseAddressList(header: string | undefined): MailAddress[] {
  if (!header) return [];
  const out: MailAddress[] = [];
  let depth = 0;
  let quoted = false;
  let current = '';
  const flush = () => {
    const raw = current.trim();
    current = '';
    if (!raw) return;
    const angle = /^(.*?)<([^<>]+)>\s*$/.exec(raw);
    const email = (angle ? angle[2] : raw).trim().replace(/^mailto:/i, '');
    if (!/^[^\s@]+@[^\s@]+$/.test(email)) return;
    const name = angle ? decodeMimeWords(angle[1].trim().replace(/^"(.*)"$/, '$1').replace(/\\(.)/g, '$1')).trim() : '';
    out.push({ name: name === email ? '' : name, email: email.toLowerCase() });
  };
  for (const ch of header) {
    if (ch === '"' ) quoted = !quoted;
    if (!quoted && ch === '<') depth += 1;
    if (!quoted && ch === '>') depth = Math.max(0, depth - 1);
    if (ch === ',' && !quoted && depth === 0) flush();
    else current += ch;
  }
  flush();
  return out;
}

/** HTML from an email made safe to show: no scripts or forms; remote images are preserved for the sandboxed reader; links open in a new tab. */
export function sanitizeMailHtml(html: string): string {
  return sanitizeHtml(html, {
    allowedTags: ['a', 'p', 'br', 'div', 'span', 'b', 'strong', 'i', 'em', 'u', 's', 'blockquote', 'pre', 'code', 'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'img', 'small', 'sub', 'sup', 'font', 'style'],
    allowedAttributes: { '*': ['style','class','id','align','valign','bgcolor','width','height'], table: ['cellpadding','cellspacing','border','role'], font: ['color','face','size'], a: ['href', 'name', 'target', 'rel'], td: ['colspan', 'rowspan'], th: ['colspan', 'rowspan'], img: ['src', 'alt', 'width', 'height'] },
    // Stylesheets are rendered only inside MessageBody's scriptless iframe with image-only network access.
    allowVulnerableTags: true,
    allowedStyles: { '*': {
      color: [/^(?:#[0-9a-f]{3,8}|[a-z]+|rgba?\([\d.,%\s]+\))$/i],
      background: [/^(?:#[0-9a-f]{3,8}|[a-z]+|rgba?\([\d.,%\s]+\))$/i],
      display: [/^(?:none|block|inline|inline-block|table|table-row|table-cell)$/],
      'background-color': [/^(?:#[0-9a-f]{3,8}|[a-z]+|rgba?\([\d.,%\s]+\))$/i],
      'font-family': [/^[\w\s,'"-]+$/], 'font-size': [/^[\d.]+(?:px|pt|em|rem|%)$/],
      'font-weight': [/^(?:normal|bold|[1-9]00)$/], 'font-style': [/^(?:normal|italic|oblique)$/],
      'text-align': [/^(?:left|right|center|justify)$/], 'text-decoration': [/^(?:none|underline|line-through)$/],
      'line-height': [/^[\d.]+(?:px|pt|em|rem|%)?$/],
      'vertical-align': [/^(?:top|middle|bottom|baseline)$/],
      'border-collapse': [/^(?:collapse|separate)$/],
      'border-spacing': [/^[\d.]+(?:px|pt)(?:\s+[\d.]+(?:px|pt))?$/],
      ...Object.fromEntries(['width','height','max-width','min-width','padding','padding-top','padding-right','padding-bottom','padding-left','margin','margin-top','margin-right','margin-bottom','margin-left','border-radius'].map(key=>[key,[/^(?:auto|0|[\d.]+(?:px|pt|em|rem|%))(?:\s+(?:auto|0|[\d.]+(?:px|pt|em|rem|%))){0,3}$/]])),
      ...Object.fromEntries(['border','border-top','border-bottom','border-left','border-right'].map(key=>[key,[/^(?:0|none|[\d.]+px\s+(?:solid|dashed|dotted)\s+(?:#[0-9a-f]{3,8}|[a-z]+))$/i]])),
    } },
    allowedSchemes: ['http', 'https', 'mailto', 'tel'],
    // The reader permits image requests only; script, frame, form and stylesheet requests remain blocked.
    allowedSchemesByTag: { img: ['cid', 'data', 'https', 'http'] },
    allowProtocolRelative: false,
    transformTags: {
      body: (tag, attribs) => ({ tagName: 'div', attribs: {...attribs,style:`${attribs.bgcolor ? 'background-color:'+attribs.bgcolor+';' : ''}${attribs.style ?? ''}`} }),
      a: (tag, attribs) => ({ tagName: 'a', attribs: { ...attribs, target: '_blank', rel: 'noopener noreferrer nofollow' } }),
    },
    exclusiveFilter: (frame) => frame.tag === 'img' && !frame.attribs.src,
  });
}

export function htmlToText(html: string): string {
  return sanitizeHtml(html.replace(/<(?:br|\/p|\/div|\/tr|\/li|\/h[1-6])\s*\/?>/gi, '\n'), { allowedTags: [], allowedAttributes: {} })
    .replace(/&nbsp;/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const header = (part: GmailPart | undefined, name: string): string | undefined =>
  part?.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value;

function walk(part: GmailPart | undefined, out: { text: string[]; html: string[]; attachments: ParsedAttachment[] }, path = 'root') {
  if (!part) return;
  const mime = (part.mimeType ?? '').toLowerCase();
  if ((part.filename || header(part, 'Content-ID')) && (part.body?.attachmentId || part.body?.data)) {
    const disposition = (header(part, 'Content-Disposition') ?? '').toLowerCase();
    out.attachments.push({
      filename: decodeMimeWords(part.filename || 'inline-image').slice(0, 300),
      mimeType: mime || 'application/octet-stream',
      size: part.body.size ?? 0,
      attachmentId: part.body.attachmentId || `part:${path}`,
      ...(header(part, 'Content-ID') ? {contentId:header(part, 'Content-ID')!.replace(/^<|>$/g,'').slice(0,500)} : {}),
      inline: disposition.startsWith('inline') || Boolean(header(part, 'Content-ID')),
    });
    return;
  }
  if (part.body?.data && mime === 'text/plain') out.text.push(decodeBase64Url(part.body.data));
  else if (part.body?.data && mime === 'text/html') out.html.push(decodeBase64Url(part.body.data));
  for (const [i,child] of (part.parts ?? []).entries()) walk(child, out, path === 'root' ? String(i) : `${path}.${i}`);
}

function authResults(p: GmailPart | undefined): ParsedMessage['auth'] {
  const raw = [header(p, 'Authentication-Results'), header(p, 'Received-SPF')].filter(Boolean).join(' ').toLowerCase();
  const pick = (name: string) => new RegExp(`\\b${name}=([a-z]+)`).exec(raw)?.[1] ?? (name === 'spf' ? /^\s*(pass|fail|softfail|neutral|none)\b/.exec(header(p, 'Received-SPF')?.toLowerCase() ?? '')?.[1] : undefined) ?? '';
  return { spf: pick('spf'), dkim: pick('dkim'), dmarc: pick('dmarc') };
}

export function parseGmailMessage(message: GmailMessage): ParsedMessage {
  const collected = { text: [] as string[], html: [] as string[], attachments: [] as ParsedAttachment[] };
  walk(message.payload, collected);
  const labels = message.labelIds ?? [];
  const rawHtml = collected.html.join('\n');
  const bodyHtml = rawHtml ? sanitizeMailHtml(rawHtml) : '';
  const bodyText = (collected.text.join('\n') || (rawHtml ? htmlToText(rawHtml) : '')).slice(0, 120_000);
  const p = message.payload;
  const from = parseAddressList(header(p, 'From'))[0] ?? { name: '', email: '' };
  return {
    gmailId: message.id,
    threadId: message.threadId,
    internalDate: new Date(Number(message.internalDate) || Date.now()),
    from,
    to: parseAddressList(header(p, 'To')),
    cc: parseAddressList(header(p, 'Cc')),
    replyTo: parseAddressList(header(p, 'Reply-To'))[0]?.email,
    subject: decodeMimeWords(header(p, 'Subject') ?? '').slice(0, 500),
    snippet: (message.snippet ?? '').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').slice(0, 400),
    bodyText,
    bodyHtml: bodyHtml.slice(0, 400_000),
    bodyFormatVersion: 3,
    messageIdHeader: header(p, 'Message-ID') ?? header(p, 'Message-Id'),
    inReplyToHeader: header(p, 'In-Reply-To')?.slice(0,500),
    referencesHeader: header(p, 'References')?.slice(0, 2000),
    labels,
    unread: labels.includes('UNREAD'),
    starred: labels.includes('STARRED'),
    inInbox: labels.includes('INBOX'),
    sent: labels.includes('SENT'),
    trashed: labels.includes('TRASH'),
    attachments: collected.attachments.slice(0, 40),
    auth: authResults(p),
    bulk: Boolean(header(p, 'List-Unsubscribe')) || /^(?:bulk|list|junk)$/i.test(header(p, 'Precedence')?.trim() ?? '') || /^auto-(?:generated|replied)/i.test(header(p, 'Auto-Submitted')?.trim() ?? ''),
    returnPath: header(p, 'Return-Path')?.replace(/[<>]/g, '').trim().toLowerCase() || undefined,
  };
}

/** Resolve a small MIME attachment included directly in Gmail's full message response. */
export function embeddedAttachment(message:GmailMessage,id:string):Buffer|null {
 if(!/^part:(root|\d+(?:\.\d+)*)$/.test(id))return null;
 let part=message.payload;
 if(id!=='part:root')for(const index of id.slice(5).split('.'))part=part?.parts?.[Number(index)];
 return part?.body?.data ? Buffer.from(part.body.data,'base64url'):null;
}
