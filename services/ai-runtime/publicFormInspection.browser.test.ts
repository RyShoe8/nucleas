import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { ACCOUNT_EVIDENCE_SCRIPT, CLICKABLE_ELEMENTS_SCRIPT } from './publicFormInspection';

const chrome = process.env.TEST_CHROME_PATH;
let available = Boolean(chrome && fs.existsSync(chrome));
try { await import(/* @vite-ignore */ 'playwright' as string); } catch { available = false; }

describe.skipIf(!available)('account gates in a real browser', () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let browser: any, page: any;
    beforeAll(async () => {
        const { chromium } = await import(/* @vite-ignore */ 'playwright' as string);
        browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox'] });
        page = await browser.newPage();
    });
    afterAll(async () => { await browser?.close(); });
    it('offers a header Sign In button that opens a dialog when the form says authentication failed (browse.fyi)', async () => {
        await page.setContent(`<header><nav><a href="/blog">Blog</a><button style="cursor:pointer">Sign In</button><button>Upgrade to Pro</button></nav></header>
            <main><h1>Submit a Resource</h1><p role="status">Unable to verify authentication. Please try again.</p>
            <form id="submitForm"><input name="name"><button type="submit">Submit Resource</button><button type="button" style="cursor:pointer">Sign up</button></form></main>`);
        const labels = (await page.evaluate(CLICKABLE_ELEMENTS_SCRIPT)).map((element: { label: string }) => element.label);
        expect(labels).toContain('Sign In');
        expect(labels).not.toContain('Blog');
        expect(labels).not.toContain('Upgrade to Pro');
        expect(labels).not.toContain('Sign up');
        expect(await page.evaluate(ACCOUNT_EVIDENCE_SCRIPT)).toMatchObject({ required: true, signedIn: false });
    });
});
