import unittest

from src.routers.countryIndices import EMPTY_TTL_SECONDS, TTL_SECONDS, bundle_ttl


class IndexBundleTtlTests(unittest.TestCase):
    def test_an_answer_without_any_value_is_not_kept_for_a_month(self):
        self.assertEqual(bundle_ttl({"a": None, "nested": {"b": None}}), EMPTY_TTL_SECONDS)
        self.assertEqual(bundle_ttl({"a": None, "nested": {"b": 0}}), TTL_SECONDS)


if __name__ == "__main__":
    unittest.main()
