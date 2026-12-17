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
        self.assertEqual(self.check(self.receipt()), 'publish')

    def test_rejects_private_or_extra_fields(self):
        receipt = self.receipt()
        receipt['assets'][0]['url'] = 'https://private.invalid/'
        with self.assertRaises(ValueError): self.check(receipt)

    def test_accepts_routine_delay_and_skips_true_silence(self):
        receipt = self.receipt()
        for row in receipt['assets']:
            row['checked_at'] = (datetime.now(timezone.utc)-timedelta(minutes=44)).isoformat()
        self.assertEqual(self.check(receipt), 'publish')
        receipt['assets'][0]['checked_at'] = (datetime.now(timezone.utc)-timedelta(minutes=46)).isoformat()
        self.assertEqual(self.check(receipt), 'stale')

    def test_rejects_duplicate_and_future_rows(self):
        receipt = self.receipt()
        receipt['assets'][0]['asset'] = receipt['assets'][1]['asset']
        with self.assertRaises(ValueError): self.check(receipt)
        receipt = self.receipt()
        receipt['assets'][0]['checked_at'] = (datetime.now(timezone.utc)+timedelta(minutes=1)).isoformat()
        with self.assertRaises(ValueError): self.check(receipt)
        receipt = self.receipt()
        receipt['assets'][0]['last_ok'] = (datetime.now(timezone.utc)+timedelta(minutes=1)).isoformat()
        with self.assertRaises(ValueError): self.check(receipt)

    def test_malformed_stale_receipt_still_fails(self):
        receipt = self.receipt()
        receipt['assets'][0]['checked_at'] = (datetime.now(timezone.utc)-timedelta(minutes=46)).isoformat()
        receipt['assets'][1]['unexpected'] = 'must not publish'
        with self.assertRaises(ValueError): self.check(receipt)

    def test_paused_only_for_scanner(self):
        receipt = self.receipt()
        scanner = next(row for row in receipt['assets'] if row['asset'] == 'scanner')
        scanner['status'] = 'paused'
        self.assertEqual(self.check(receipt), 'publish')
        receipt['assets'][0]['status'] = 'paused'
        with self.assertRaises(ValueError): self.check(receipt)

if __name__ == '__main__': unittest.main()
