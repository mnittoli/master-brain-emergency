from datetime import datetime, timezone, timedelta
import json
from pathlib import Path
import tempfile
import unittest

from validate_brain_heartbeat import validate

ROOT = Path(__file__).resolve().parent

class BrainReceiptTests(unittest.TestCase):
    def receipt(self):
        manifest = json.loads((ROOT / 'assets.json').read_text())
        now = datetime.now(timezone.utc).isoformat()
        return {'version': 1, 'source': 'brain', 'assets': [
            {'asset': a['id'], 'source': 'brain', 'status': 'not_reporting',
             'checked_at': now, 'last_ok': None, 'last_change': now}
            for a in manifest['assets'] if a['source'] == 'brain']}

    def check(self, receipt):
        with tempfile.TemporaryDirectory() as root:
            path = Path(root) / 'receipt.json'
            path.write_text(json.dumps(receipt))
            return validate(path)

    def test_exact_fresh_labels_only_receipt(self):
        self.assertTrue(self.check(self.receipt()))

    def test_rejects_private_or_extra_fields(self):
        receipt = self.receipt()
        receipt['assets'][0]['url'] = 'https://private.invalid/'
        with self.assertRaises(ValueError): self.check(receipt)

    def test_rejects_stale_and_duplicate_rows(self):
        receipt = self.receipt()
        receipt['assets'][0]['checked_at'] = (datetime.now(timezone.utc)-timedelta(hours=2)).isoformat()
        with self.assertRaises(ValueError): self.check(receipt)
        receipt = self.receipt()
        receipt['assets'][0]['asset'] = receipt['assets'][1]['asset']
        with self.assertRaises(ValueError): self.check(receipt)

    def test_paused_only_for_scanner(self):
        receipt = self.receipt()
        scanner = next(row for row in receipt['assets'] if row['asset'] == 'scanner')
        scanner['status'] = 'paused'
        self.assertTrue(self.check(receipt))
        receipt['assets'][0]['status'] = 'paused'
        with self.assertRaises(ValueError): self.check(receipt)

if __name__ == '__main__': unittest.main()
