// Data layer for Lookback. Handlers import the exported functions and
// never contain raw SQL.
//
// The real client talks to Netlify Database (managed Postgres) through
// @netlify/database. Tests inject an in-memory mock by setting
// globalThis.__MOCK_DB__ to an object implementing the same four
// functions; the mock reuses the validators exported here so both
// paths enforce exactly the same rules.
import { getDatabase } from '@netlify/database';

export const COLUMNS = ['good', 'improve', 'action'];

export function err(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

// Postgres unique-violation (23505) surfaces differently per driver:
// node-postgres and the Neon HTTP driver set e.code, but a gateway in
// front may mask it, so match the code, the constraint name, and the
// message text (including a nested cause). Live 6 Dec 2026: a duplicate
// vote came back 500 because the masked error matched none of the old
// checks, even though the database correctly rejected the row.
export function isUniqueViolation(e) {
  if (!e) return false;
  const msg =
    String(e.message || '') + ' ' + String((e.cause && e.cause.message) || '');
  return (
    e.code === '23505' ||
    /23505/.test(msg) ||
    /duplicate key/i.test(msg) ||
    /unique constraint/i.test(msg) ||
    (typeof e.constraint === 'string' && /pkey|_key$/i.test(e.constraint))
  );
}

export function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function isStringLen(v, min, max) {
  return typeof v === 'string' && v.trim().length >= min && v.trim().length <= max;
}

export function validateCardInput(body) {
  const errors = [];
  if (!body || typeof body !== 'object') return ['Request body must be a JSON object.'];
  if (!isStringLen(body.author, 1, 30)) errors.push('author must be 1-30 characters.');
  if (!isStringLen(body.text, 1, 280)) errors.push('text must be 1-280 characters.');
  if (!COLUMNS.includes(body.column)) {
    errors.push('column must be one of: ' + COLUMNS.join(', ') + '.');
  }
  return errors;
}

export function validateVoteInput(body) {
  const errors = [];
  if (!body || typeof body !== 'object') return ['Request body must be a JSON object.'];
  if (!Number.isInteger(body.card_id) || body.card_id <= 0) {
    errors.push('card_id must be an integer greater than 0.');
  }
  if (!isStringLen(body.voter_id, 1, 64)) errors.push('voter_id must be 1-64 characters.');
  return errors;
}

function toCard(row) {
  return {
    id: Number(row.id),
    author: row.author,
    text: row.text,
    column: row.col,
    votes: Number(row.votes),
    created_at: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
  };
}

let cachedDb = null;
function getDb() {
  if (!cachedDb) cachedDb = getDatabase();
  return cachedDb;
}

// Real client: Netlify Database (Postgres). The tables are created by
// netlify/database/migrations/20261206000000_create_lookback.sql.
const realClient = {
  async listCards() {
    const db = getDb();
    const rows = await db.sql`SELECT id, author, text, col, votes, created_at FROM cards ORDER BY created_at ASC, id ASC`;
    return rows.map(toCard);
  },

  async createCard(input) {
    const errors = validateCardInput(input);
    if (errors.length > 0) throw err(400, errors.join(' '));
    const db = getDb();
    const rows = await db.sql`INSERT INTO cards (author, text, col) VALUES (${input.author.trim()}, ${input.text.trim()}, ${input.column}) RETURNING id, author, text, col, votes, created_at`;
    return toCard(rows[0]);
  },

  async voteCard(input) {
    const errors = validateVoteInput(input);
    if (errors.length > 0) throw err(400, errors.join(' '));
    const db = getDb();
    const found = await db.sql`SELECT id FROM cards WHERE id = ${input.card_id}`;
    if (found.length === 0) throw err(404, 'Card not found.');
    // Deterministic 409: check first, so the response does not depend on
    // how the driver surfaces the unique-violation error. The votes
    // primary key stays the backstop for races.
    const already = await db.sql`SELECT card_id FROM votes WHERE card_id = ${input.card_id} AND voter_id = ${input.voter_id}`;
    if (already.length > 0) throw err(409, 'You already voted on this card.');
    try {
      await db.sql`INSERT INTO votes (card_id, voter_id) VALUES (${input.card_id}, ${input.voter_id})`;
    } catch (e) {
      if (isUniqueViolation(e)) {
        throw err(409, 'You already voted on this card.');
      }
      throw e;
    }
    const rows = await db.sql`UPDATE cards SET votes = votes + 1 WHERE id = ${input.card_id} RETURNING id, author, text, col, votes, created_at`;
    return toCard(rows[0]);
  },

  async getStats() {
    const db = getDb();
    const totalRows = await db.sql`SELECT COUNT(*)::int AS c FROM cards`;
    const byColRows = await db.sql`SELECT col, COUNT(*)::int AS c FROM cards GROUP BY col`;
    const votesRows = await db.sql`SELECT COALESCE(SUM(votes), 0)::int AS s FROM cards`;
    const topRows = await db.sql`SELECT id, author, text, col, votes, created_at FROM cards ORDER BY votes DESC, created_at ASC, id ASC LIMIT 1`;
    const byColumn = { good: 0, improve: 0, action: 0 };
    for (const r of byColRows) byColumn[r.col] = Number(r.c);
    return {
      total: Number(totalRows[0].c),
      byColumn,
      totalVotes: Number(votesRows[0].s),
      topCard: topRows.length > 0 ? toCard(topRows[0]) : null,
    };
  },
};

function getClient() {
  if (globalThis.__MOCK_DB__) return globalThis.__MOCK_DB__;
  return realClient;
}

export async function listCards() {
  return getClient().listCards();
}

export async function createCard(input) {
  return getClient().createCard(input);
}

export async function voteCard(input) {
  return getClient().voteCard(input);
}

export async function getStats() {
  return getClient().getStats();
}
