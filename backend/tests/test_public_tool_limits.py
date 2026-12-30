import unittest

from src.utils.public_tool_limits import (
    valid_docker_query,
    valid_docker_repo,
    valid_docker_tag,
)


class PublicToolLimitTests(unittest.TestCase):
    def test_docker_repository_validation_accepts_normal_names_only(self):
        self.assertTrue(valid_docker_repo("library/node"))
        self.assertTrue(valid_docker_repo("amonemisa/personal-site"))
        self.assertFalse(valid_docker_repo("https://example.com/repo"))
        self.assertFalse(valid_docker_repo("../registry"))
        self.assertFalse(valid_docker_repo("UPPER/Name"))

    def test_docker_tag_and_query_validation_bound_cardinality_inputs(self):
        self.assertTrue(valid_docker_tag("24-alpine3.22"))
        self.assertTrue(valid_docker_query("alpine"))
        self.assertFalse(valid_docker_tag("bad/tag"))
        self.assertFalse(valid_docker_query("a" * 65))
        self.assertFalse(valid_docker_query("alpine?page=all"))


if __name__ == "__main__":
    unittest.main()
