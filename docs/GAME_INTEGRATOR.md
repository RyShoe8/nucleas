# Game integrator

Adds a game to a games website end to end. Built for PlayBound; any site that
serves the games protocol below can use it.

## Flow

1. Someone adds a game on the site (PlayBound: Admin → Catalog → Add Games). The
   site creates a draft and queues a run.
2. Every 10 minutes `/api/cron/game-integrations` takes one queued game per
   company that turned the integrator on (Content → Game integrator).
3. The run, in `src/lib/gameIntegrator/pipeline.ts`:
   - opens the source link, official site, GitHub, Steam and PCGamingWiki pages
     and the top search results, in code;
   - asks a research model for facts, each with the page and the exact words;
   - keeps a fact only when those words are on that page (`facts.ts`);
   - wires multiplayer, Party, LAN, couch, dedicated server and player counter
     from the settled facts (`wiring.ts`);
   - builds a one-click install recipe from the latest GitHub release (`install.ts`);
   - suggests editions and mods whose pages open;
   - writes the editorial in the company Voice, using the site's own published
     pages as examples. Code checks it, a review model checks it, and it gets one
     rewrite (`editorial.ts`);
   - writes everything back and completes the run. The site moves the game to
     testing and never publishes.

## Spend

Each run has a hard cap: the company setting ($5 by default) or the site's run
budget, whichever is smaller (`budget.ts`). A call is only made when what has
been spent plus a $0.40 reserve fits under the cap. A call that reports no cost
is charged the reserve. When the cap is reached, the wiring already written is
kept and the step that was left is marked to do.

## Protocol

The site serves `/api/integrations/nucleas/games`, signed like the roundup
endpoint (`x-nucleas-timestamp`, `x-nucleas-signature` = HMAC-SHA256 of
`timestamp.METHOD.path?query.body`). Operations: `POST ?op=claim`,
`GET ?op=context&slug=`, `POST ?op=create|apply|heartbeat|complete`. The site
holds the queue and the lease, and refuses publication fields and every write to
a published game.

## Research standard

The integrator follows `docs/AI_RESEARCH_STANDARD.md` with its own pipeline:
code opens every page, model facts are leads until code finds their quote on
the page, and paid models write and review.

## Verification

`npx vitest run src/lib/gameIntegrator`. No network, models or database.
