const permitted = new Set(['ok', 'warning', 'problem', 'not_reporting', 'paused']);
const problemReasons = {
  mac: 'Mac free space is below 4 GiB.',
  brain: 'A scheduled Brain check failed.',
  orchestra: 'The internal Orchestra check failed.',
  scanner: 'Scanner health checks failed.',
  gcs: 'The latest cloud backup failed or is overdue.',
  github: 'The GitHub check failed.',
  openrouter: 'The OpenRouter check failed.'
};
const problemReason = asset => problemReasons[asset.id] ||
  (asset.source === 'brain' ? 'The latest website check failed.' : 'The latest health check failed.');
const when = value => {
  const n = Date.parse(value || '');
  return Number.isFinite(n) ? n : null;
};

export function viewState(asset, receipt, now = Date.now(), staleMinutes = 45) {
  const checked = when(receipt?.checked_at);
  if (!receipt || receipt.asset !== asset.id || receipt.source !== asset.source ||
      !permitted.has(receipt.status) ||
      (receipt.status === 'paused' && asset.id !== 'scanner') || checked === null ||
      (receipt.status === 'warning' && asset.id !== 'mac') ||
      checked > now + 5 * 60_000 ||
      now - checked > staleMinutes * 60_000) {
    const staleAt = checked !== null && checked <= now ?
      new Date(checked + staleMinutes * 60_000).toISOString() : null;
    return {status: 'not reporting', lastOk: when(receipt?.last_ok) === null ? null : receipt.last_ok,
            lastChange: staleAt || (when(receipt?.last_change) === null ? null : receipt.last_change),
            freeGiB: null};
  }
  return {status: receipt.status === 'not_reporting' ? 'not reporting' : receipt.status,
          lastOk: when(receipt.last_ok) === null ? null : receipt.last_ok,
          lastChange: when(receipt.last_change) === null ? null : receipt.last_change,
          freeGiB: asset.id === 'mac' && typeof receipt.free_gib === 'number' &&
            Number.isFinite(receipt.free_gib) && receipt.free_gib >= 0 ? receipt.free_gib : null};
}

// Only speaks when every card is stale and at least one was read before.
export function lateNote(manifest, receipts, now = Date.now()) {
  const rows = manifest.assets.map(asset => [viewState(asset, receipts[asset.id], now, manifest.stale_minutes), when(receipts[asset.id]?.checked_at)]);
  const times = rows.map(row => row[1]).filter(at => at !== null && at <= now);
  if (!times.length || rows.some(row => row[0].status !== 'not reporting')) return '';
  const hours = Math.max(1, Math.round((now - Math.max(...times)) / 3_600_000));
  return `This outside copy is about ${hours} ${hours === 1 ? 'hour' : 'hours'} old, so it cannot say what is up or down right now.`;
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
    badge.className = state.status.replace(' ', '-');
    badge.textContent = state.status === 'paused' ? 'Paused on purpose' : state.status;
    const reason = doc.createElement('p');
    reason.textContent = state.status === 'problem' ? problemReason(asset) :
      state.status === 'warning' ? 'Mac free space is below 10 GiB.' :
      state.status === 'paused' ? 'Legacy Scanner reporting is paused by Mike.' :
      state.status === 'not reporting' ? 'No recent status update.' : '';
    const freeSpace = doc.createElement('p');
    if (asset.id === 'mac' && state.freeGiB !== null)
      freeSpace.textContent = `Free space: ${state.freeGiB.toFixed(2)} GiB`;
    const lastOk = doc.createElement('p');
    lastOk.textContent = `Last OK: ${state.lastOk ? new Date(state.lastOk).toLocaleString() : 'never reported'}`;
    const change = doc.createElement('p');
    change.textContent = `Last change: ${state.lastChange ? new Date(state.lastChange).toLocaleString() : 'never reported'}`;
    card.append(title, badge);
    if (reason.textContent) card.append(reason);
    if (freeSpace.textContent) card.append(freeSpace);
    card.append(lastOk, change); grid.append(card);
  }
}
