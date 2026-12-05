// Local tests for Lookback handlers. Uses an in-memory mock database
// injected via globalThis.__MOCK_DB__, so no network or Netlify
// account is needed. The mock reuses the validators from db.js, so it
// enforces exactly the same rules as the real Postgres client.
// Exits non-zero on any failure.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { err, validateCardInput, validateVoteInput } from './netlify/functions/db.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

let failures = 0;
let total = 0;
function check(name, cond, extra = '') {
  total++;
  if (cond) {
    console.log('PASS: ' + name);
  } else {
    failures++;
    console.log('FAIL: ' + name + (extra ? ' :: ' + extra : ''));
  }
}

// In-memory mock database implementing the same four functions as
// the real client in db.js, with the same validation and errors.
function createMockDb() {
  let cards = [];
  let votes = [];
  let nextId = 1;
  return {
    async listCards() {
      return [...cards]
        .sort((a, b) => new Date(a.created_at) - new Date(b.created_at) || a.id - b.id)
        .map((c) => ({ ...c }));
    },
    async createCard(input) {
      const errors = validateCardInput(input);
      if (errors.length > 0) throw err(400, errors.join(' '));
      const card = {
        id: nextId++,
        author: input.author.trim(),
        text: input.text.trim(),
        column: input.column,
        votes: 0,
        created_at: new Date().toISOString(),
      };
      cards.push(card);
      return { ...card };
    },
    async voteCard(input) {
      const errors = validateVoteInput(input);
      if (errors.length > 0) throw err(400, errors.join(' '));
      const card = cards.find((c) => c.id === input.card_id);
      if (!card) throw err(404, 'Card not found.');
      if (votes.some((v) => v.card_id === input.card_id && v.voter_id === input.voter_id)) {
        throw err(409, 'You already voted on this card.');
      }
      votes.push({ card_id: input.card_id, voter_id: input.voter_id });
      card.votes += 1;
      return { ...card };
    },
    async getStats() {
      const byColumn = { good: 0, improve: 0, action: 0 };
      for (const c of cards) byColumn[c.column] += 1;
      const totalVotes = cards.reduce((s, c) => s + c.votes, 0);
      const top = [...cards].sort(
        (a, b) => b.votes - a.votes || new Date(a.created_at) - new Date(b.created_at) || a.id - b.id,
      )[0] || null;
      return { total: cards.length, byColumn, totalVotes, topCard: top ? { ...top } : null };
    },
    _clear() { cards = []; votes = []; nextId = 1; },
  };
}

globalThis.__MOCK_DB__ = createMockDb();

const cardsHandler = (await import('./netlify/functions/cards.js')).default;
const voteHandler = (await import('./netlify/functions/vote.js')).default;
const statsHandler = (await import('./netlify/functions/stats.js')).default;

function postJson(path, body) {
  return new Request('http://localhost' + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

// 1. GET /api/cards on an empty board
let res = await cardsHandler(new Request('http://localhost/api/cards'));
let data = await res.json();
check('GET cards on empty board returns 200', res.status === 200, 'status=' + res.status);
check('GET cards on empty board returns empty array', Array.isArray(data.cards) && data.cards.length === 0, JSON.stringify(data));

// 2. GET /api/stats on an empty board
res = await statsHandler(new Request('http://localhost/api/stats'));
data = await res.json();
check('GET stats on empty board returns 200', res.status === 200, 'status=' + res.status);
check('GET stats empty total is 0', data.total === 0, JSON.stringify(data));
check('GET stats empty byColumn all zero', data.byColumn?.good === 0 && data.byColumn?.improve === 0 && data.byColumn?.action === 0, JSON.stringify(data));
check('GET stats empty totalVotes is 0', data.totalVotes === 0, JSON.stringify(data));
check('GET stats empty topCard is null', data.topCard === null, JSON.stringify(data));

// 3. POST a valid card in each column
res = await cardsHandler(postJson('/api/cards', { author: 'Alex', text: 'Standup kept everyone in sync', column: 'good' }));
data = await res.json();
check('POST valid good card returns 200', res.status === 200, 'status=' + res.status);
check('POST good card returns id 1 and votes 0', data.card?.id === 1 && data.card?.votes === 0, JSON.stringify(data));
check('POST good card keeps author and column', data.card?.author === 'Alex' && data.card?.column === 'good', JSON.stringify(data));

res = await cardsHandler(postJson('/api/cards', { author: 'Maya', text: 'Reviews took too long', column: 'improve' }));
data = await res.json();
check('POST valid improve card returns 200', res.status === 200, 'status=' + res.status);
check('POST improve card returns id 2', data.card?.id === 2, JSON.stringify(data));

res = await cardsHandler(postJson('/api/cards', { author: 'Jon', text: 'Shorten review SLA to one day', column: 'action' }));
data = await res.json();
check('POST valid action card returns 200', res.status === 200, 'status=' + res.status);
check('POST action card returns id 3', data.card?.id === 3, JSON.stringify(data));

// 4. GET /api/cards lists all three in creation order
res = await cardsHandler(new Request('http://localhost/api/cards'));
data = await res.json();
check('GET cards returns 3 cards', Array.isArray(data.cards) && data.cards.length === 3, JSON.stringify(data));
check('GET cards are ordered oldest first', data.cards?.[0]?.id === 1 && data.cards?.[2]?.id === 3, JSON.stringify(data));

// 5. POST invalid cards (each rule)
const invalidCards = [
  [{ author: '', text: 'Something', column: 'good' }, 'empty author'],
  [{ author: 'A'.repeat(31), text: 'Something', column: 'good' }, 'author 31 chars'],
  [{ author: 'Alex', text: '', column: 'good' }, 'empty text'],
  [{ author: 'Alex', text: 'T'.repeat(281), column: 'good' }, 'text 281 chars'],
  [{ author: 'Alex', text: 'Something', column: 'other' }, 'bad column'],
  [{ author: 'Alex', text: 'Something' }, 'missing column'],
  [{ text: 'Something', column: 'good' }, 'missing author'],
];
for (const [body, label] of invalidCards) {
  res = await cardsHandler(postJson('/api/cards', body));
  check('POST invalid card (' + label + ') returns 400', res.status === 400, 'status=' + res.status);
}
res = await cardsHandler(new Request('http://localhost/api/cards', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: '{not json',
}));
check('POST card with invalid JSON returns 400', res.status === 400, 'status=' + res.status);

// 6. POST a valid vote
res = await voteHandler(postJson('/api/vote', { card_id: 1, voter_id: 'voter-1' }));
data = await res.json();
check('POST valid vote returns 200', res.status === 200, 'status=' + res.status);
check('POST vote bumps card 1 to 1 vote', data.card?.id === 1 && data.card?.votes === 1, JSON.stringify(data));

// 7. Duplicate vote from the same voter on the same card
res = await voteHandler(postJson('/api/vote', { card_id: 1, voter_id: 'voter-1' }));
check('POST duplicate vote returns 409', res.status === 409, 'status=' + res.status);

// 8. A different voter can vote on the same card
res = await voteHandler(postJson('/api/vote', { card_id: 1, voter_id: 'voter-2' }));
data = await res.json();
check('POST vote from a second voter returns 200', res.status === 200, 'status=' + res.status);
check('POST second vote bumps card 1 to 2 votes', data.card?.votes === 2, JSON.stringify(data));

// 9. The same voter can vote on a different card
res = await voteHandler(postJson('/api/vote', { card_id: 2, voter_id: 'voter-1' }));
data = await res.json();
check('POST vote on another card by same voter returns 200', res.status === 200, 'status=' + res.status);
check('POST vote on card 2 gives it 1 vote', data.card?.id === 2 && data.card?.votes === 1, JSON.stringify(data));

// 10. POST invalid votes (each rule)
const invalidVotes = [
  [{ card_id: 0, voter_id: 'voter-1' }, 'card_id 0'],
  [{ card_id: -1, voter_id: 'voter-1' }, 'card_id -1'],
  [{ card_id: 1.5, voter_id: 'voter-1' }, 'card_id 1.5'],
  [{ card_id: '1', voter_id: 'voter-1' }, 'card_id string'],
  [{ card_id: 1, voter_id: '' }, 'empty voter_id'],
  [{ card_id: 1, voter_id: 'V'.repeat(65) }, 'voter_id 65 chars'],
  [{ voter_id: 'voter-1' }, 'missing card_id'],
];
for (const [body, label] of invalidVotes) {
  res = await voteHandler(postJson('/api/vote', body));
  check('POST invalid vote (' + label + ') returns 400', res.status === 400, 'status=' + res.status);
}
res = await voteHandler(new Request('http://localhost/api/vote', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: '{not json',
}));
check('POST vote with invalid JSON returns 400', res.status === 400, 'status=' + res.status);

// 11. Vote on an unknown card
res = await voteHandler(postJson('/api/vote', { card_id: 999, voter_id: 'voter-1' }));
check('POST vote on unknown card returns 404', res.status === 404, 'status=' + res.status);

// 12. GET /api/stats after votes
res = await statsHandler(new Request('http://localhost/api/stats'));
data = await res.json();
check('GET stats total is 3', data.total === 3, JSON.stringify(data));
check('GET stats byColumn is 1/1/1', data.byColumn?.good === 1 && data.byColumn?.improve === 1 && data.byColumn?.action === 1, JSON.stringify(data));
check('GET stats totalVotes is 3', data.totalVotes === 3, JSON.stringify(data));
check('GET stats topCard is card 1 with 2 votes', data.topCard?.id === 1 && data.topCard?.votes === 2, JSON.stringify(data));

// 13. Method not allowed
res = await cardsHandler(new Request('http://localhost/api/cards', { method: 'PUT' }));
check('PUT /api/cards returns 405', res.status === 405, 'status=' + res.status);
res = await voteHandler(new Request('http://localhost/api/vote'));
check('GET /api/vote returns 405', res.status === 405, 'status=' + res.status);
res = await statsHandler(new Request('http://localhost/api/stats', { method: 'POST' }));
check('POST /api/stats returns 405', res.status === 405, 'status=' + res.status);

// 14. Static server: public files return HTTP 200
const server = http.createServer(async (req, rsp) => {
  try {
    const file = req.url === '/' ? 'index.html' : req.url.slice(1);
    const body = await readFile(join(__dirname, 'public', file));
    const type = file.endsWith('.css') ? 'text/css' : file.endsWith('.js') ? 'text/javascript' : 'text/html';
    rsp.writeHead(200, { 'content-type': type });
    rsp.end(body);
  } catch {
    rsp.writeHead(404);
    rsp.end('not found');
  }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const pageRes = await fetch(`http://127.0.0.1:${port}/index.html`);
const pageText = await pageRes.text();
check('Static server index.html returns 200', pageRes.status === 200, 'status=' + pageRes.status);
check('index.html contains Lookback title', pageText.includes('Lookback'));
check('index.html contains tagline', pageText.includes('Look back, move forward.'));
check('index.html has three columns', pageText.includes('Went well') && pageText.includes('Could be better') && pageText.includes('Action items'));
const appRes = await fetch(`http://127.0.0.1:${port}/app.js`);
check('Static server app.js returns 200', appRes.status === 200, 'status=' + appRes.status);
const cssRes = await fetch(`http://127.0.0.1:${port}/styles.css`);
check('Static server styles.css returns 200', cssRes.status === 200, 'status=' + cssRes.status);
server.close();

console.log(failures === 0 ? `ALL TESTS PASSED (${total}/${total})` : failures + ' TEST(S) FAILED out of ' + total);
process.exit(failures === 0 ? 0 : 1);
