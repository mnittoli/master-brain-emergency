const permitted = new Set(['ok', 'problem', 'not_reporting']);
const when = value => {
  const n = Date.parse(value || '');
  return Number.isFinite(n) ? n : null;
};

export function viewState(asset, receipt, now = Date.now(), staleMinutes = 90) {
  const checked = when(receipt?.checked_at);
  if (!receipt || receipt.asset !== asset.id || receipt.source !== asset.source ||
      !permitted.has(receipt.status) || checked === null ||
      checked > now + 5 * 60_000 ||
      now - checked > staleMinutes * 60_000) {
    const staleAt = checked !== null && checked <= now ?
      new Date(checked + staleMinutes * 60_000).toISOString() : null;
    return {status: 'not reporting', lastOk: when(receipt?.last_ok) === null ? null : receipt.last_ok,
            lastChange: staleAt || (when(receipt?.last_change) === null ? null : receipt.last_change)};
  }
  return {status: receipt.status === 'not_reporting' ? 'not reporting' : receipt.status,
          lastOk: when(receipt.last_ok) === null ? null : receipt.last_ok,
          lastChange: when(receipt.last_change) === null ? null : receipt.last_change};
}

export function renderStatus(doc, manifest, receipts, now = Date.now()) {
  const grid = doc.getElementById('assets');
  grid.replaceChildren();
  for (const asset of manifest.assets) {
    const state = viewState(asset, receipts[asset.id], now, manifest.stale_minutes);
    const card = doc.createElement('article');
    card.className = 'asset';
    const title = doc.createElement('h2'); title.textContent = asset.label;
    const badge = doc.createElement('strong');
    badge.className = state.status.replace(' ', '-'); badge.textContent = state.status;
    const lastOk = doc.createElement('p');
    lastOk.textContent = `Last OK: ${state.lastOk ? new Date(state.lastOk).toLocaleString() : 'never reported'}`;
    const change = doc.createElement('p');
    change.textContent = `Last change: ${state.lastChange ? new Date(state.lastChange).toLocaleString() : 'never reported'}`;
    card.append(title, badge, lastOk, change); grid.append(card);
  }
}
