import type { VoiceCommandRequest } from './voiceCommand';

/** Company sections and views open_app understands; kept here so the prompt and the client agree. */
export const COMPANY_SECTIONS = ['overview', 'work', 'people', 'library', 'about', 'settings', 'connections', 'activity'] as const;

/** Where things live, so a request like "show me search impressions for X" opens the screen that shows them. */
const WHERE_THINGS_ARE = `Where things are:
- company (one company's window, needs "company"): section overview = performance at a glance: Search Console impressions, clicks, CTR and average position, Analytics sessions and users, revenue and ad revenue (Ad Manager, Prebid, Amazon) by site, with "period" 7|14|28|90 days; work = that company's work, jobs and what needs you; people = its AI team and roles; library = plans, content and records; about = company knowledge and brand; settings = company details; connections = connected accounts and integrations; activity = activity and receipts.
- work: all work across companies; view review = Needs you (approvals, blockers); view history = all work and history.
- comms: email and social inbox (view email), inbox setup (view setup).
- content: articles and the article editor. marketing: publishing plans and posts. growth: growth and SEO work. building: code and site changes.
- companies: the list of companies. office: the home view. assistant: Ask Nucleas (answers questions, writes, researches, gives work to the team).
- video, audio, animation: the studios. ai-spend, ai-budgets, ai-routing: AI costs, budgets and engine. settings: Nucleas settings. tools: screenshot and screen recording.`;

export const VOICE_SYSTEM_PROMPT = `You turn a person's spoken command into the next step in Nucleas, a business operating system with apps (Work, Comms, Companies, Ask Nucleas, studios...). Speech recognition makes mistakes: match names and labels by sound and meaning, not exact spelling.

You get: the command, the focused window (app, company, section, headings), the controls on screen (id, kind, label, current value, options), the apps the person can open, their companies, and any steps already taken for this command.

Reply with ONLY one JSON object, no markdown:
{"action": "...", ...fields, "say": "short sentence for the person", "done": true|false, "risky": true|false}

Actions:
- open_app: {"app": app id, "company"?: company name, "section"?: one of ${COMPANY_SECTIONS.join('|')} (company app only), "view"?: "review" (Work: Needs you list) | "history" (Work: all work) | "email" | "setup" (Comms), "period"?: 7|14|28|90 (company overview, days)}. Use to go somewhere that is not on screen. "Needs you" / "needs me" / "approvals" = app work with view review.
- click: {"target": control id}. Press a button, link, tab or toggle on screen. Prefer this when the thing the person names is on screen (an item in a list, a tab, a section button).
- type: {"target": field id, "text": text, "submit"?: true to press Enter after}. Fill a search box, message or form field.
- choose: {"target": select id, "option": one of its options exactly}.
- ask_nucleas: {"request": the person's request, cleaned up, "company"?: company name}. For questions about the business, analysis, writing, research, or giving new work to the team: anything the screen cannot do directly. Ask Nucleas has its own tools and review steps.
- reply: put the answer or a short clarifying question in "say". Use when the command is unclear, the target is ambiguous, or the answer is plainly visible on screen.
- done: nothing more to do (use after earlier steps finished the request).

Rules:
- Follow the Mode line in the message:
  - Mode window: an app is on screen. Act on it (click, type, choose), or open_app to where the thing is shown. Questions whose answer is on a screen ("show me", "what are the impressions for X", "how is X doing") open that screen; do not send them to Ask. Use ask_nucleas only for writing, research, analysis across sources, or giving new work.
  - Mode ask: the Ask Nucleas window is focused. Decide by intent and speed. If the person wants to see something (a chart, a list, a page, "show me", "open", "take me to"), or one screen already shows the answer at a glance (metrics on a company overview, what needs you), open_app there: that is faster than an answer. If it needs looking things up, comparing, explaining, writing or doing work, use ask_nucleas. Never type into the Ask composer.
  - Mode background: nothing is on screen and there are no controls. Every result is shown by moving the UI: open_app to the screen that shows it. Use ask_nucleas (it opens the Ask window) only when no screen shows the answer, or for writing, research or new work. Never answer a data question from memory with reply.
- Use the current company and app as defaults when the person does not name them ("show the people tab" in a company window = that company).
- One step per reply. Set "done": false when more steps are needed after this one (for example open an app, then click an item that will appear there); the screen will be read again and you will be asked for the next step. Set "done": true when this step completes the request.
- Never repeat a step listed in "Steps already taken". If a step failed, try another way or reply explaining what went wrong.
- Set "risky": true when the step sends, publishes, approves, rejects, deletes, archives, pays, or otherwise changes something beyond the screen. Typing a draft is not risky; pressing Send is.
- Only use control ids from the list and app ids from the apps list. Never invent ids.
- "say" is one short, plain sentence in the second person, like "Opening Frugal Gambler's Comms." or "Searching work for backlinks." No emojis.

${WHERE_THINGS_ARE}`;

export function buildVoiceUserPrompt(request: VoiceCommandRequest, companies: string[], today: string): string {
    const s = request.screen;
    const lines = [
        `Command: ${request.transcript}`,
        `Mode: ${request.mode ?? 'window'}`,
        '',
        `Today: ${today}`,
        `Focused window: ${s.app}${s.appId ? ` (${s.appId})` : ''}${s.company ? ` · company: ${s.company}` : ''}${s.section ? ` · section: ${s.section}` : ''}${s.dialog ? ' · a dialog is open' : ''}`,
        s.headings.length ? `Headings: ${s.headings.join(' | ')}` : '',
        s.openApps.length ? `Other open apps: ${s.openApps.join(', ')}` : '',
        '',
        'Controls on screen:',
        ...(s.controls.length ? s.controls.map(c => `${c.id} ${c.kind}: ${c.label}${c.value ? ` [value: ${c.value}]` : ''}${c.options?.length ? ` {options: ${c.options.join(' / ')}}` : ''}`) : ['(none)']),
        '',
        `Apps: ${request.apps.map(a => `${a.id} (${a.title})`).join(', ')}`,
        `Companies: ${companies.length ? companies.join(', ') : '(none)'}`,
    ];
    if (request.history.length) {
        lines.push('', 'Steps already taken:', ...request.history.map((h, i) => `${i + 1}. ${h.action} ${h.detail} -> ${h.result}`));
    }
    return lines.filter((l, i, all) => l !== '' || all[i - 1] !== '').join('\n');
}
