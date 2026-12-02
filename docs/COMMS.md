# Comms (social inbox)

Comms is the OS window for replies, mentions, quotes and direct messages from company social accounts, plus a feed of our own posts with their numbers. Bluesky is live; Facebook Pages and Gmail join later (see the plan doc linked from the project).

## Inboxes

- **Personal**: one owner. Nobody else sees it, administrators included (they cannot read someone's Personal inbox).
- **Team**: created by an **administrator** only (Comms → Setup → New inbox → Team), optionally tied to one company. Everyone who can see that company (plain Users included) finds it under "Team inboxes you can add" and adds it to their own Comms, which makes them a member. The creator starts as a **lead**; leads (and administrators) manage members, leads and accounts. A Team inbox with members always keeps at least one lead.
- Each connected account is in **one inbox only**, so an item is never in two queues.
- Existing Gmail mailboxes are not moved: Mail works exactly as before.

## The window

The sidebar runs top to bottom: **Needs You** (open items assigned to you, open direct messages nobody has taken, and
important unread email), **Feed** (email and social together, with per-account filters), **Email** (all mailboxes, then
each one; needs Mail access), **Social** (all accounts, then each one, then Our posts), **Sync now** and **Setup**. A
search box filters whatever list is showing. There is no Mark done: replying answers an item, and assigning one puts it
in that person's Needs You.

## Bluesky

Uses the company's existing Bluesky integration (`handle:app-password`). In Setup, a manager or administrator who manages the inbox adds the account; it syncs right away and then every 5 minutes (`/api/cron/comms-sync`, protected by `CRON_SECRET`).

- Taken in: replies, mentions and quotes (from notifications), direct messages, and our own top-level posts with likes, replies, reposts and quotes.
- Replies under one of our posts become one conversation per person per post; a thread elsewhere is one conversation; each DM chat is one conversation.
- Posts are shown whole: text, images, video (opens on Bluesky), link card, quoted post.
- DMs need an app password created with "Allow access to your direct messages". If it lacks that, Setup says so and only public items are taken in.
- Opening a conversation checks its thread on Bluesky, so replies made in the Bluesky app are picked up and count as answers.

## No double replies

1. Typing a reply marks the item "X is replying" for 10 minutes (refreshed while typing). Others see it and can take over.
2. A reply is sent against the conversation version its writer was reading. If something arrived or someone replied since, the writer sees it and must choose "Send anyway".
3. A send lock held during the Bluesky call stops two sends at once, even when both chose "Send anyway".
4. Every send carries a client-made key; the same key never posts twice (double clicks, retries).
5. Replies made outside Nucleas bump the version and mark the item answered.

## Not yet

AI triage and drafts, rules and auto-reply (the inbox `autonomy` setting exists but is `off` and unused), Facebook Pages (needs a Nucleas Meta app and App Review), and email in the Comms queue.
