import { voteCard, jsonResponse } from './db.js';

export default async (req) => {
  try {
    if (req.method !== 'POST') {
      return jsonResponse({ error: 'Method not allowed.' }, 405);
    }
    let body;
    try {
      body = await req.json();
    } catch {
      return jsonResponse({ error: 'Request body must be valid JSON.' }, 400);
    }
    const card = await voteCard(body);
    return jsonResponse({ card });
  } catch (e) {
    return jsonResponse({ error: e.message || 'Internal error.' }, e.status || 500);
  }
};

export const config = { path: '/api/vote' };
