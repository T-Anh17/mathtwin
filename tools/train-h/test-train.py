"""Small offline tests for the source-balancing policy; no real text or GPU required."""
from collections import Counter
from pathlib import Path
import sys
import unittest

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from train import balanced_indices


class SamplingTests(unittest.TestCase):
    def setUp(self):
        self.examples = [(None, None, None, source) for source, count in
                         [('real', 8), ('generated', 3), ('synthetic', 40)] for _ in range(count)]

    def test_small_sources_are_balanced_without_losing_the_large_source(self):
        indices = balanced_indices(self.examples, 60, 8301)
        self.assertEqual(Counter(self.examples[i][3] for i in indices),
                         {'real': 20, 'generated': 20, 'synthetic': 20})
        self.assertEqual(len({i for i in indices if self.examples[i][3] == 'synthetic'}), 20)
        self.assertEqual(len({i for i in indices if self.examples[i][3] == 'real'}), 8)
        self.assertEqual(len({i for i in indices if self.examples[i][3] == 'generated'}), 3)

    def test_reproducible_but_changes_by_epoch(self):
        self.assertEqual(balanced_indices(self.examples, 60, 8301), balanced_indices(self.examples, 60, 8301))
        self.assertNotEqual(balanced_indices(self.examples, 60, 8301), balanced_indices(self.examples, 60, 8302))

    def test_invalid_or_missing_sources_fail(self):
        with self.assertRaises(ValueError):
            balanced_indices(self.examples, 61, 1)
        with self.assertRaises(ValueError):
            balanced_indices(self.examples[:8], 60, 1)


if __name__ == '__main__':
    unittest.main()
