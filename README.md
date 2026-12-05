# Lookback

Look back, move forward.

Lookback is a shared team retrospective board. Anyone with the link can add a card to one of three columns (Went well, Could be better, Action items) and vote on cards. One board is shared by all visitors.

## Structure

```
lookback/
  netlify.toml                 Build config: publish "public", functions "netlify/functions",
                               redirect /api/* to /.netlify/functions/:splat
  package.json                 ESM package, dependency @netlify/database
  public/
    index.html                 Single page UI: three columns, add-card form, stats line
    styles.css                 Clean, calm styling
    app.js                     Frontend logic (fetch calls to /api/*, voter id in localStorage)
  netlify/functions/
    db.js                      Data layer (real Postgres client + validators + jsonResponse)
    cards.js                   GET /api/cards (list), POST /api/cards (add)
    vote.js                    POST /api/vote (one vote per person per card)
    stats.js                   GET /api/stats (totals and top card)
  netlify/database/migrations/
    20261206000000_create_lookback.sql   cards + votes tables
  test-local.mjs               Local test suite (mock database, no network)
```

## How it works

- State lives in Netlify Database (managed Postgres), in two tables: `cards` (id, author, text, column, votes, created_at) and `votes` (card_id, voter_id), with a primary key on (card_id, voter_id) so the database itself rejects a second vote from the same person on the same card.
- `POST /api/cards` validates every field on the server: author 1-30 chars, text 1-280 chars, column one of good, improve, action.
- `POST /api/vote` validates card_id (integer greater than 0) and voter_id (1-64 chars) on the server, returns 404 for an unknown card and 409 when that voter already voted on that card.
- `GET /api/cards` returns cards ordered by creation time, oldest first. `GET /api/stats` returns the total, the count per column, total votes, and the top card (most votes, oldest wins ties).
- Handlers never contain raw SQL. All database access goes through `netlify/functions/db.js`, which returns the real Postgres client on Netlify or the injected mock in tests.

## Run locally

```bash
npm install
npx netlify dev
```

Then open http://localhost:8888. `netlify dev` serves the static site and the functions together, with the database working locally once it is linked.

Without the Netlify CLI, serve the frontend only:

```bash
python3 -m http.server 8000 --directory public
```

Note: the API calls will fail in that mode, because there are no functions running. Use `netlify dev` for the full app.

## Tests

```bash
node test-local.mjs
```

The suite injects an in-memory mock database, calls each handler with real Request objects, and checks: empty list and stats, valid and invalid card posts, list ordering, valid votes, duplicate vote (409), invalid votes (400), vote on an unknown card (404), stats totals, method not allowed, and the static page serving. It exits non-zero on any failure.
