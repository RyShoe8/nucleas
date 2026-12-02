import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import MessageBody from './MessageBody';
import { shortDate } from './types';


describe('message body', () => {
  it('shows HTML mail in a frame that cannot run scripts, and plain text as text', () => {
    const framed = renderToStaticMarkup(<MessageBody html="<p>Hi</p>" text="Hi" />);
    expect(framed).toContain('<iframe');
    expect(framed).toContain('sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"');
    expect(framed).not.toContain('allow-scripts');
    expect(framed).toContain('Content-Security-Policy');
    expect(renderToStaticMarkup(<MessageBody html="" text="Plain <b>text</b>" />)).toContain('Plain &lt;b&gt;text&lt;/b&gt;');
  });

  it('formats dates compactly', () => {
    expect(shortDate(new Date(Date.now() - 400 * 86400000).toISOString())).toMatch(/\d/);
  });
});
