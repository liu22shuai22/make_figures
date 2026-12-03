import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import api


class FontStartupTests(unittest.TestCase):
    def test_missing_default_fails_startup_with_deployment_hint(self):
        with patch.object(api, 'resolve_render_font', return_value=None):
            with self.assertRaisesRegex(RuntimeError, 'install-fonts.sh'):
                api.check_render_fonts()

    def test_corrupt_default_is_rejected(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'broken.ttf'
            path.write_bytes(b'not a font')
            with patch.object(api, 'resolve_render_font', return_value=path):
                with self.assertRaisesRegex(RuntimeError, '无法读取'):
                    api.check_render_fonts()

    def test_real_font_substitution_is_named_truthfully(self):
        path = api.resolve_render_font('simsun')
        self.assertIsNotNone(path)
        actual = api.render_font_name(path)
        # Exercise a real readable font as a fallback for another logical choice.
        with patch.object(api, 'resolve_render_font', return_value=path):
            option = next(item for item in api.list_render_fonts() if item['id'] == 'simkai')
            if path.name != 'simkai.ttf':
                self.assertEqual(option['label'], f'{actual}（替代楷体）')

