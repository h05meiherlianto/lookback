const $ = (id) => document.getElementById(id);

function getVoterId() {
  let id = localStorage.getItem('lookback-voter-id');
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem('lookback-voter-id', id);
  }
  return id;
}

function getVotedSet() {
  try {
    return new Set(JSON.parse(localStorage.getItem('lookback-voted') || '[]'));
  } catch {
    return new Set();
  }
}

function markVoted(cardId) {
  const set = getVotedSet();
  set.add(cardId);
  localStorage.setItem('lookback-voted', JSON.stringify([...set]));
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function loadBoard() {
  const voted = getVotedSet();
  const res = await fetch('/api/cards');
  const data = await res.json();
  const cards = data.cards || [];
  const byColumn = { good: [], improve: [], action: [] };
  for (const c of cards) byColumn[c.column].push(c);
  for (const col of ['good', 'improve', 'action']) {
    const box = $('cards-' + col);
    box.innerHTML = '';
    if (byColumn[col].length === 0) {
      box.innerHTML = '<p class="empty">No cards yet.</p>';
      continue;
    }
    for (const c of byColumn[col]) {
      const div = document.createElement('div');
      div.className = 'retro-card';
      const already = voted.has(c.id);
      div.innerHTML =
        '<p>' + escapeHtml(c.text) + '</p>' +
        '<div class="meta"><span>' + escapeHtml(c.author) + ' - ' + c.votes + ' vote' + (c.votes === 1 ? '' : 's') + '</span>' +
        '<button class="vote-btn" data-id="' + c.id + '"' + (already ? ' disabled' : '') + '>' +
        (already ? 'Voted' : 'Vote') + '</button></div>';
      box.appendChild(div);
    }
  }
  document.querySelectorAll('.vote-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const cardId = Number(btn.dataset.id);
      btn.disabled = true;
      const r = await fetch('/api/vote', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ card_id: cardId, voter_id: getVoterId() }),
      });
      if (r.status === 409) {
        markVoted(cardId);
        showMessage('You already voted on this card.', true);
      } else if (!r.ok) {
        const d = await r.json().catch(() => ({}));
        showMessage(d.error || 'Could not vote. Please try again.', true);
        btn.disabled = false;
      } else {
        markVoted(cardId);
        await refresh();
      }
    });
  });
}

async function loadStats() {
  const res = await fetch('/api/stats');
  const s = await res.json();
  const top = s.topCard ? ' Top card: "' + s.topCard.text + '" (' + s.topCard.votes + ' votes).' : '';
  $('stats-line').textContent =
    s.total + ' card' + (s.total === 1 ? '' : 's') + ' - ' +
    s.totalVotes + ' vote' + (s.totalVotes === 1 ? '' : 's') + '.' + top;
}

function showMessage(text, isError) {
  const el = $('form-message');
  el.textContent = text;
  el.className = 'result ' + (isError ? 'error' : 'ok');
}

async function refresh() {
  await loadBoard();
  await loadStats();
}

$('add-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const author = $('add-author').value.trim();
  const text = $('add-text').value.trim();
  const column = $('add-column').value;
  const res = await fetch('/api/cards', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ author, text, column }),
  });
  if (!res.ok) {
    const d = await res.json().catch(() => ({}));
    showMessage(d.error || 'Could not add the card. Please try again.', true);
    return;
  }
  $('add-text').value = '';
  showMessage('Card added.', false);
  await refresh();
});

refresh();
