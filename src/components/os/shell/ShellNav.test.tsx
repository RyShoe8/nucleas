import { expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { PhoneTabs, ShellRail } from './ShellNav';

const go = { home() {}, open() {}, ask() {} };
it('rail lists every team space, the organization and the waiting count', () => {
    const html = renderToStaticMarkup(<ShellRail current="team:creative" go={go} admin count={3} />);
    for (const label of ['Office', 'Needs you', 'Marketing', 'Content', 'Creative', 'Engineering', 'Support', 'Operations', 'Companies and clients', 'Comms', 'Settings', 'Ask Nucleas']) expect(html).toContain(label);
    expect(html).toContain('3 waiting');
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
});
it('hides Settings from members and keeps phone tabs to five', () => {
    expect(renderToStaticMarkup(<ShellRail current="office" go={go} admin={false} count={0} />)).not.toContain('Settings');
    const tabs = renderToStaticMarkup(<PhoneTabs current="office" go={go} admin={false} count={0} />);
    expect(tabs.match(/<button/g)).toHaveLength(5);
    for (const label of ['Office', 'Needs you', 'Teams', 'Comms', 'More']) expect(tabs).toContain(label);
});
