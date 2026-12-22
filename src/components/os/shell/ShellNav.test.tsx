import { expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { PhoneTabs, ShellRail } from './ShellNav';

const go = { home() {}, open() {}, ask() {} };
it('rail lists every team space, the organization and the waiting count', () => {
    const html = renderToStaticMarkup(<ShellRail current="team:creative" go={go} admin count={3} />);
    for (const label of ['Office', 'Needs you', 'Marketing', 'Content', 'Creative', 'Engineering', 'Support', 'Operations', 'Companies', 'Tools', 'Comms', 'Settings', 'Ask']) expect(html).toContain(label);
    expect(html).toContain('3 waiting');
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
});
it('hides Settings from members and keeps phone tabs to five', () => {
    expect(renderToStaticMarkup(<ShellRail current="office" go={go} admin={false} count={0} />)).not.toContain('Settings');
    const tabs = renderToStaticMarkup(<PhoneTabs current="office" go={go} admin={false} count={0} />);
    expect(tabs.match(/<button/g)).toHaveLength(5);
    for (const label of ['Needs you', 'Office', 'Comms', 'Ask', 'More']) expect(tabs).toContain(label);
});
it('shows what teammates are working on now, three at most', () => {
    const working = [1, 2, 3, 4].map(n => ({ id: String(n), title: `Task ${n}`, companyName: 'PlayBound', open: { window: 'work', payload: { jobId: String(n) } } }));
    const html = renderToStaticMarkup(<ShellRail current="office" go={go} admin={false} count={0} working={working} />);
    expect(html).toContain('Working now'); expect(html).toContain('Task 3'); expect(html).not.toContain('Task 4'); expect(html).toContain('1 more in Work');
    expect(renderToStaticMarkup(<ShellRail current="office" go={go} admin={false} count={0} />)).not.toContain('Working now');
});
it('starts with the same four places, in the same order, on the rail and on phones', () => {
    const order = ['Needs you', 'Office', 'Comms', 'Ask'];
    for (const html of [renderToStaticMarkup(<ShellRail current={null} go={go} admin count={0} />), renderToStaticMarkup(<PhoneTabs current={null} go={go} admin count={0} />)]) {
        const labels = [...html.matchAll(/<button[^>]*title="([^"]+)"/g)].map(m => m[1]);
        expect(labels.slice(0, 4)).toEqual(order);
    }
});
