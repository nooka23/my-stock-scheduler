import unittest
from datetime import datetime
from unittest.mock import MagicMock, patch

import daily_review_news_guard as guard


class ReviewGuardTest(unittest.TestCase):
    def test_slot_uses_korean_date_and_tolerates_scheduler_jitter(self):
        now = datetime.fromisoformat('2026-12-16T21:18:00+00:00')
        anchor, start, cutoff = guard.slot_bounds(now, 6)
        self.assertEqual(anchor.isoformat(), '2026-12-17T06:00:00+09:00')
        self.assertEqual(start.isoformat(), '2026-12-17T05:50:00+09:00')
        self.assertEqual(cutoff.isoformat(), '2026-12-17T06:15:00+09:00')

    def test_partial_coverage_is_not_a_publish_failure(self):
        row = {'review_status': 'REVIEWED', 'reviewed_at': '2026-12-17T21:04:00Z',
               'collection_status': 'PARTIAL', 'candidate_count': 1000}
        self.assertEqual(guard.state_for(row), 'published')
        self.assertEqual(guard.state_for({**row, 'review_status': 'PENDING'}), 'pending')
        self.assertEqual(guard.state_for({**row, 'review_status': 'PENDING', 'candidate_count': 0}), 'failed_collection')
        self.assertEqual(guard.state_for(None), 'missing_collection')

    def test_slot_does_not_accept_another_run_time(self):
        anchor, start, cutoff = guard.slot_bounds(datetime.fromisoformat('2026-12-17T15:18:00+09:00'), 15)
        db = MagicMock()
        q = db.table.return_value.select.return_value.eq.return_value
        q.gte.return_value.lt.return_value.order.return_value.limit.return_value.execute.return_value.data = []
        self.assertIsNone(guard.slot_run(db, anchor, start, cutoff))
        db.table.return_value.select.return_value.eq.assert_called_once_with('review_date', '2026-12-17')
        q.gte.assert_called_once_with('collected_at', '2026-12-17T14:50:00+09:00')
        q.gte.return_value.lt.assert_called_once_with('collected_at', '2026-12-17T15:15:00+09:00')

    @patch.object(guard, 'snapshot')
    @patch.object(guard.subprocess, 'run')
    def test_retry_refuses_changed_snapshot(self, command, snap):
        snap.return_value = ([{}], {'run_id': 'newer', 'output_sha256': 'new'})
        self.assertEqual(guard.recover({'run_id': 'expected', 'input_sha256': 'old',
                                        'candidate_count': 1}, '2026-12-17'), 'snapshot_changed')
        command.assert_not_called()


if __name__ == '__main__':
    unittest.main()
