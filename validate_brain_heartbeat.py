#!/usr/bin/env python3
"""Fail closed before a Brain receipt can enter the public status branch."""
from datetime import datetime, timezone, timedelta
import json
from pathlib import Path
import sys

# Brain's systemd writer runs every 30 minutes. The 45-minute window allows
# routine writer/scheduler delay while the public page uses the same cutoff.
MAX_AGE = timedelta(minutes=45)

def timestamp(value):
    if value is None:
        return None
    if not isinstance(value, str):
        raise ValueError('timestamp type')
    parsed = datetime.fromisoformat(value.replace('Z', '+00:00'))
    if parsed.tzinfo is None:
        raise ValueError('timestamp timezone')
    return parsed.astimezone(timezone.utc)

def validate(path):
    manifest = json.loads(Path(__file__).with_name('assets.json').read_text())
    expected = {row['id'] for row in manifest['assets'] if row['source'] == 'brain'}
    data = json.loads(Path(path).read_text())
    if set(data) != {'version', 'source', 'assets'} or data['version'] != 1 or data['source'] != 'brain':
        raise ValueError('receipt envelope')
    rows = data['assets']
    if not isinstance(rows, list) or len(rows) != len(expected):
        raise ValueError('asset count')
    seen = set()
    now = datetime.now(timezone.utc)
    stale = False
    for row in rows:
        if not isinstance(row, dict) or set(row) != {'asset', 'source', 'status', 'checked_at', 'last_ok', 'last_change'}:
            raise ValueError('row fields')
        asset = row['asset']
        if asset not in expected or asset in seen or row['source'] != 'brain':
            raise ValueError('asset identity')
        seen.add(asset)
        if row['status'] not in ('ok', 'problem', 'not_reporting', 'paused'):
            raise ValueError('status')
        if row['status'] == 'paused' and asset != 'scanner':
            raise ValueError('paused asset')
        checked = timestamp(row['checked_at'])
        if checked is None or checked > now:
            raise ValueError('future or missing checked_at')
        if now - checked > MAX_AGE:
            stale = True
        for field in ('last_ok', 'last_change'):
            value = timestamp(row[field])
            if value is not None and value > now:
                raise ValueError('future timestamp')
    return 'stale' if stale else 'publish'

if __name__ == '__main__':
    print(validate(sys.argv[1]))
