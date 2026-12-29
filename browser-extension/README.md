# Nucleas Form Assistant

This Manifest V3 Chrome/Edge extension fills a prepared Nucleas listing in the person's own browser. It uses that browser's existing login. Choose **Submit** for Chrome first with remote fallback when available, or **Submit in my browser** when only local execution is available. The fallback can claim the entry only before Chrome receives it. Choose **Submit in my browser** to run supported free listings. The extension follows same-origin steps, pauses for human checks, reserves one send with Nucleas and reports explicit listing confirmations. Lost receipts require verification. Choose **Fill in my browser** to retain manual control.

## Take control

Press Escape or click a page field to pause automatic work. For an empty input that Nucleas did not recognize, choose a prepared value in the assistant and continue. Nucleas keeps existing entries. Check the form before approving the send. The tab stays on your computer.

The assistant waits for the next step to finish loading. It checks the destination, visible controls and selected options again before sending. If the page stays on the same step or shows an error, read the message on the form. The assistant will leave that step open.

## Install

[Chrome Web Store listing](https://chromewebstore.google.com/detail/ioaicilhhglgjpjffpceconeclcikhif) once approved. Install only one copy. Manual setup remains available below.

Load this directory unpacked from `chrome://extensions` (or `edge://extensions`) with Developer mode enabled. Keep the directory in place. Alternatively download and extract `/desktop/form-fill/extension.zip` from Nucleas. On updates, replace the files and select Reload on the extensions page. This unpacked build does not auto-update from the Web Store.

In a prepared opportunity choose **Fill in my browser**. Approve access to the particular destination the first time. Matching plain fields, text areas, rich text, dates, and native selects are filled. Existing values and edits are preserved. Review and submit yourself. On later same-origin pages, the entry stays available for 30 minutes; use **Fill this step** for delayed or multi-step forms. Pin the extension to see or copy all prepared fields.

Ambiguous matches, custom dropdowns, passwords, consent controls, file uploads, cross-origin frames, and closed shadow roots require manual input. There is no AI call or API cost for matching. This is separate from the automated VPS submission workflow.

## Privacy and permission boundaries

- During automatic submissions the extension reports opening the form and whether a person intervened. These activity records contain the handoff, organization and listing IDs, a timestamp and an assistance flag. They expire after 35 days. No page contents, field values or typed text are sent in activity reports. Final send reservations and receipts remain part of the listing history.
- Creating a handoff requires company-manager access and a currently eligible saved opportunity.
- A random, hashed, one-time token transfers only prepared listing fields. It expires in ten minutes. It carries no login cookies, password, or inbox access. The token is in the URL fragment and removed from browser history on entry.
- The extension bridge accepts packets only from the dedicated `https://nucleas.app/desktop/form-fill/index.html` page. Site access is optional and requested per destination.
- Entries are held only in Chrome's session storage, expire after 30 minutes, and are removed when their tab closes or you choose Forget. Nothing is synced across browsers.
- Page scripts are bundled, not remotely downloaded. Data is rendered with textContent, never innerHTML.
- The assistant supports the top-level target page, its open shadow roots and same-origin TinyMCE editors. A redirect to another origin is not filled.

## Build and test

From the repository root:

    node scripts/package-browser-extension.cjs
    npm run extension:test
    desktop/node_modules/.bin/electron.cmd desktop/scripts/browser-extension-smoke.cjs

Package generation includes only the explicitly listed extension runtime files. The ZIP is served from `public/desktop/form-fill/extension.zip`. It should be regenerated whenever the extension changes. No Web Store publication is performed by this repository.
