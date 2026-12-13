"""Unit tests for lossless, read-only synthetic payload profiling."""
import copy
import unittest
from qa.blocked13.profile_fullbundle_payload import pages_for, verify_pages, exact_except_timestamp, quantile


class PayloadScopeTests(unittest.TestCase):
    def test_reassembly_preserves_exact_records(self):
        records = [{"id": f"r{i}", "amountMinor": i * 3, "currency": "ريال"} for i in range(101)]
        pages = pages_for(records, 7)
        self.assertEqual(len(pages), 15)
        self.assertEqual(len(verify_pages(records, pages)), 64)

    def test_dropped_page_fails_strictly(self):
        records = [{"id": i, "journal": [{"d": i, "c": i}]} for i in range(11)]
        pages = pages_for(records, 3)
        with self.assertRaisesRegex(AssertionError, "lost or mutated"):
            verify_pages(records, pages[:-1])

    def test_changed_money_in_page_fails(self):
        records = [{"id": "x", "amountMinor": 100}]
        pages = copy.deepcopy(pages_for(records))
        pages[0][0]["amountMinor"] = 101
        with self.assertRaisesRegex(AssertionError, "lost or mutated"):
            verify_pages(records, pages)

    def test_timestamp_metadata_only_is_accepted(self):
        before = {"ledger": [{"id": "a", "amountMinor": 150}], "inventory": [{"id": "i", "quantity": 2}],
                  "stats": {"lastSyncedAt": "2026-12-12T16:40:01.000Z", "dbName": "one"}}
        after = copy.deepcopy(before)
        after["stats"]["lastSyncedAt"] = "2026-12-12T16:40:05.000Z"
        self.assertTrue(exact_except_timestamp(before, after))

    def test_monetary_difference_fails_even_with_timestamp_exception(self):
        before = {"ledger": [{"id": "a", "amountMinor": 150}],
                  "stats": {"lastSyncedAt": "A", "dbName": "one"}}
        after = copy.deepcopy(before)
        after["ledger"][0]["amountMinor"] = 151
        after["stats"]["lastSyncedAt"] = "B"
        with self.assertRaisesRegex(AssertionError, "financial or historical"):
            exact_except_timestamp(before, after)

    def test_unrelated_metadata_difference_fails(self):
        before = {"ledger": [], "stats": {"lastSyncedAt": "A", "schemaVersion": 11}}
        after = {"ledger": [], "stats": {"lastSyncedAt": "B", "schemaVersion": 12}}
        with self.assertRaisesRegex(AssertionError, "financial or historical"):
            exact_except_timestamp(before, after)

    def test_removed_history_key_fails(self):
        before = {"ledger": [], "inventory": [], "stats": {"lastSyncedAt": "A"}}
        after = {"ledger": [], "stats": {"lastSyncedAt": "B"}}
        with self.assertRaisesRegex(AssertionError, "key additions or omissions"):
            exact_except_timestamp(before, after)

    def test_percentile_is_bounded_by_observations(self):
        samples = [10, 11, 12, 13, 14]
        self.assertEqual(quantile(samples, .95), 13.8)
        self.assertEqual(quantile(samples, 0), 10)


if __name__ == "__main__":
    unittest.main()
