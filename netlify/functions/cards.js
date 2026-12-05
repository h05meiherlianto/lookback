import { listCards, createCard, jsonResponse } from './db.js';

export default async (req) => {
  try {
    if (req.method === 'GET') {
      const cards = await listCards();
      return jsonResponse({ cards });
    }

    if (req.method === 'POST') {
      let body;
      try {
        body = await req.json();
      } catch {
        return jsonResponse({ error: 'Request body must be valid JSON.' }, 400);
      }
      const card = await createCard(body);
      return jsonResponse({ card });
    }

    return jsonResponse({ error: 'Method not allowed.' }, 405);
  } catch (e) {
    return jsonResponse({ error: e.message || 'Internal error.' }, e.status || 500);
  }
};

export const config = { path: '/api/cards' };
