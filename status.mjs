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

const liveUrl = 'https://brain.mikenittoli.com/emergency-heartbeat.json';
const brainFields = ['asset','source','status','checked_at','last_ok','last_change'];
function validTime(value, now) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value)) return false;
  const day = Date.parse(value.slice(0,10)+'T00:00:00Z');
  return Number.isFinite(day) && new Date(day).toISOString().startsWith(value.slice(0,10)) &&
    Date.parse(value) <= now + 5 * 60_000; // same clock allowance as viewState
}

// Validate the entire feed before exposing even one row. Age belongs to viewState:
// an old direct check must stay visibly stale even if the saved copy says OK.
function readBatch(batch, manifest, source, via, now) {
  if (batch?.version !== 1 || batch.source !== source || !Array.isArray(batch.assets)) return null;
  const expected = new Set(manifest.assets.filter(a => a.source === source).map(a => a.id));
  if (!expected.size || batch.assets.length !== expected.size) return null;
  const rows = {};
  for (const row of batch.assets) {
    if (row?.source !== source || !expected.delete(row.asset) || !permitted.has(row.status) ||
        (row.status === 'paused' && row.asset !== 'scanner') ||
        (row.status === 'warning' && row.asset !== 'mac') ||
        !validTime(row.checked_at,now) ||
        (row.last_ok !== null && !validTime(row.last_ok,now)) ||
        (row.last_change !== null && !validTime(row.last_change,now))) return null;
    if (source === 'brain' && Object.keys(row).some(k => !brainFields.includes(k))) return null;
    rows[row.asset] = {...row, via};
  }
  return rows;
}

export async function loadFeed(manifest, source, fetcher = fetch, clock = Date.now) {
  const copy = `https://raw.githubusercontent.com/${manifest.repository}/heartbeat-${source}/heartbeat.json?t=${clock()}`;
  const attempts = source === 'brain' ? [[liveUrl, 3000, 'Brain directly']] : [];
  attempts.push([copy, 6000, 'GitHub copy']);
  for (const [url, timeout, via] of attempts) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const response = await fetcher(url, {cache:'no-store', credentials:'omit',
        redirect:'error', signal:controller.signal});
      if (response.status !== 200) continue;
      const rows = readBatch(await response.json(), manifest, source, via, clock());
      if (rows && !controller.signal.aborted) return rows;
    } catch {
      // Includes a denied origin, connection timeout or unreadable JSON.
    } finally {
      clearTimeout(timer);
    }
  }
  return {};
}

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
    const checked = doc.createElement('p');
    const receipt = receipts[asset.id];
    checked.textContent = receipt
      ? `Checked by ${asset.source === 'mac' ? 'Mac' : 'Brain'}: ${new Date(receipt.checked_at).toLocaleString()} (${receipt.via})`
      : 'No check received.';
    const lastOk = doc.createElement('p');
    lastOk.textContent = `Last OK: ${state.lastOk ? new Date(state.lastOk).toLocaleString() : 'never reported'}`;
    const change = doc.createElement('p');
    change.textContent = `Last change: ${state.lastChange ? new Date(state.lastChange).toLocaleString() : 'never reported'}`;
    card.append(title, badge);
    if (reason.textContent) card.append(reason);
    if (freeSpace.textContent) card.append(freeSpace);
    card.append(checked, lastOk, change); grid.append(card);
  }
}
