import { getStats, jsonResponse } from './db.js';

export default async (req) => {
  try {
    if (req.method !== 'GET') {
      return jsonResponse({ error: 'Method not allowed.' }, 405);
    }
    const stats = await getStats();
    return jsonResponse(stats);
  } catch (e) {
    return jsonResponse({ error: e.message || 'Internal error.' }, e.status || 500);
  }
};

export const config = { path: '/api/stats' };
