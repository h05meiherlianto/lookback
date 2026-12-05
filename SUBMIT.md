# Lookback

**One-line description:** A shared retrospective board where a team looks back together and votes on what to fix next.

**Theme:** Work tools

**Primitive:** Netlify Database

## How the app uses Netlify

Lookback is a static single page app with a small server API built entirely on Netlify Functions and Netlify Database. The shared board lives in managed Postgres: a cards table holds every retrospective card (author, text, column, vote count), and a votes table records one row per person per card, with a primary key on (card_id, voter_id) so the database itself rejects a duplicate vote. Three functions power the app: cards.js lists the board and accepts new cards with strict server-side validation, vote.js records a vote and returns 409 when that person already voted on that card, and stats.js returns the totals per column, the total votes, and the top card. A migration in netlify/database/migrations creates both tables and the column index, and the @netlify/database package in package.json is what provisions the database on deploy. Each function declares its own route with config.path, so the frontend calls plain /api/cards, /api/vote, and /api/stats.
