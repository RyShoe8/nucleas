# Mail (unified Gmail inbox)

All connected Gmail mailboxes in one inbox (Mail window). Managers and administrators only. A synced copy of each mailbox is kept in Nucleas's database (the last 30 days on first connect, then incremental via Gmail's history API every 5 minutes and on "Sync now"). Disconnecting a mailbox deletes its copy; Gmail itself is never changed by disconnecting.

## Google setup for your own Workspace (recommended first step)

For mailboxes in your own Google Workspace (for example ryanschumacher@themediashop.co and platform addresses in the same organization), use an **Internal** app: no verification, no warning, no account limit, no security assessment.

1. In the Google Cloud console, create (or pick) a project **inside your Workspace organization** and enable the **Gmail API**.
2. OAuth consent screen → user type **Internal**; add scopes `gmail.modify` and `gmail.send`.
3. Credentials → create an OAuth client (Web application) with the redirect URI `https://os.nucleas.app/api/os/mail/google/callback`.
4. Set `GOOGLE_MAIL_CLIENT_ID` and `GOOGLE_MAIL_CLIENT_SECRET` on the server (Mail falls back to `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` when they are not set, so the Analytics sign-in can stay a separate, External app).
5. Comms → Setup → Connect Gmail (or the existing Mail connection), sign in as each mailbox. Only accounts inside that Workspace can connect. Desktop connections refresh the originating window; web connections started in Comms return to Comms Setup.

### `redirect_uri_mismatch`

Gmail uses a different callback from Nucleas login and company Analytics. Register the exact callback on the OAuth client selected by `GOOGLE_MAIL_CLIENT_ID` (or `GOOGLE_CLIENT_ID` when Mail has no dedicated client):

- `https://os.nucleas.app/api/os/mail/google/callback`
- `https://nucleas.app/api/os/mail/google/callback` if connecting from that host too.

Comms → Setup → Google sign-in troubleshooting shows the callback for the current host. Add it under **Authorized redirect URIs**, not JavaScript origins, with no trailing slash. The `returnTo=comms` UI destination is signed in OAuth state and never appended to the registered callback. A Google-side mismatch happens before Nucleas receives a callback, so the app cannot fix it by redirecting after sign-in.

Mailboxes outside the organization need the options below.

## Google setup, other cases

Scopes: `gmail.modify` (read, label, archive) is a **restricted** scope; `gmail.send` is a *sensitive* scope. Every Gmail scope that can read message bodies (`gmail.readonly`, `gmail.metadata`, `gmail.modify`, `mail.google.com`) is restricted, so this cannot be done with lighter permissions.

1. Google Cloud console → the project behind `GOOGLE_CLIENT_ID`: enable the **Gmail API**.
2. OAuth consent screen → add `https://www.googleapis.com/auth/gmail.modify` and `https://www.googleapis.com/auth/gmail.send`.
3. Credentials → the OAuth client → add the authorized redirect URI `https://os.nucleas.app/api/os/mail/google/callback` (and `https://nucleas.app/...` if used).
4. Choose how the consent screen is published (what restricted scopes mean for you):
   - **In production, unverified (recommended to start).** No review needed. Each person connecting a mailbox sees an "unverified app" warning (Advanced → continue). Limit: **100 different Google accounts over the app's lifetime** (an account counts once it has authorized, even if later disconnected). Plenty for your platform and client mailboxes; don't connect and disconnect test accounts freely. Do not leave the app in *Testing*: Google expires refresh tokens after 7 days.
   - **Internal** (Workspace only): no warning and no limit, but only mailboxes inside your own Google Workspace organization can connect, not client domains or personal Gmail.
   - **Verified.** Needed only to go beyond 100 accounts or remove the warning. For restricted scopes Google requires app verification **and an annual third-party security assessment (CASA)**, which takes weeks and costs money. Not needed for this private use.
   - A client's Workspace admin can also mark the app as trusted for their domain, which helps with their own admin policies but does not lift the 100-account limit.

Each client mailbox owner must approve the permissions when you connect it. `CRON_SECRET` protects `/api/cron/mail-sync` (already in `vercel.json`, every 5 minutes).

## Spam: what keeps the main box clean

Every incoming message is triaged into **Important / Normal** (the main box), **Updates**, **Promotions** or **Suspicious**; nothing is deleted, every place is one click away, and each message shows why it was put there.

- Mail from people you have written to, from your own and your clients' domains, and in conversations you are in, stays in the main box, unless the sender fails authentication (a forged known contact is filed as Suspicious).
- Signals: SPF/DKIM/DMARC results, look-alike domains (`playb0und.club`), display-name spoofing, mismatched reply-to/return-path, urgent account/payment wording with links, link shorteners, executable attachments; bulk headers and Gmail's own categories for newsletters and notifications; cold sales outreach from strangers.
- You teach it: **Spam** files the conversation as spam in Gmail and blocks the sender or domain; **Not spam** brings everything from that sender back and allows them from now on; **Move to** puts one conversation where you want it. Your decisions always beat the rules.
- Uncertain mail gets an AI second opinion (see below).

## AI help

- **Summarize** (2-4 sentences, cached and shown in the list), **Draft reply** (written into the reply box; optionally with your instruction; never sent automatically) and **Make a job** (the conversation becomes a request that the normal job designer takes over; needs a company, defaulting to the mailbox's) use the AI engine's normal models and cost level.
- **Second opinion on spam:** messages the rules flag as uncertain are looked at by a free model right after each sync. It must be 85% sure to call something suspicious and 60% sure to move anything else; a decision you made is never overwritten. Real customers asking genuine questions are never suspicious.
- Email is untrusted text written by strangers: every prompt says it is data and to ignore instructions inside it, and model output is only ever shown to a person or used to file a message.
