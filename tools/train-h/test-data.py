"""Opt-in Python checks in the isolated training venv; no real images or truth."""
import importlib.util
from pathlib import Path
import random
import sys
import unittest

sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location('prepare_data', Path(__file__).with_name('prepare-data.py'))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
from PIL import Image, ImageFont


class DataSafetyTests(unittest.TestCase):
    def test_real_corpus_cannot_bypass_pair_isolation_by_being_rendered(self):
        split = {'trainDev': ['real-01'], 'valDev': ['real-03']}
        for row in [{'source': 'real', 'pair': 'real-03'}, {'source': 'synthetic', 'origin': 'real', 'pair': 'real-03'},
                    {'source': 'synthetic', 'origin': 'real', 'pair': 'real-02'}]:
            with self.assertRaises(ValueError):
                module.assert_train_provenance(row, split)
        module.assert_train_provenance({'source': 'synthetic', 'origin': 'real', 'pair': 'real-01'}, split)

    def test_arrow_mapping_preserves_original_and_never_silently_drops_other_symbols(self):
        vocab = set('AB ->=1')
        for symbol, expected in [('→', '->'), ('⟶', '->'), ('⇒', '=>')]:
            original, label, unknown = module.normalize_label(f'A {symbol} B', vocab, 'ascii')
            self.assertEqual(original, f'A {symbol} B')
            self.assertEqual(label, f'A {expected} B')
            self.assertFalse(unknown)
        self.assertEqual(module.normalize_label('A → B', vocab, 'reject')[2], {'→'})
        self.assertEqual(module.normalize_label('A → B ∞', vocab, 'ascii')[2], {'∞'})

    def test_arrow_strokes_keep_the_three_original_symbols_distinct(self):
        font = ImageFont.load_default(size=40)
        images = [module.render(f'A {symbol} B', font, random.Random(8202))[0] for symbol in module.ARROW_LABELS]
        self.assertEqual(len({image.tobytes() for image in images}), 3)
        self.assertTrue(all(image.height == 32 for image in images))

    def test_augmentation_is_reproducible_bounded_and_keeps_full_image(self):
        image = Image.new('RGB', (600, 32), 'white')
        first, params = module.augment(image, random.Random(8202))
        second, other = module.augment(image, random.Random(8202))
        self.assertEqual(first.tobytes(), second.tobytes())
        self.assertEqual(params, other)
        self.assertEqual(first.height, 32)
        self.assertLessEqual(abs(params['rotation']), 3)
        self.assertLessEqual(first.width, 2051)
        self.assertGreater(first.width, 400)

    def test_normalization_composes_vietnamese_without_stripping_accents(self):
        original, label, unknown = module.normalize_label('  Tổng   = 12 ', set('Tổng =12'), 'ascii')
        self.assertEqual(original, 'Tổng = 12')
        self.assertEqual(label, original)
        self.assertFalse(unknown)


if __name__ == '__main__':
    unittest.main()
