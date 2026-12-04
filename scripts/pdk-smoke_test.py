"""Regression tests for smoke-run reporting."""
import contextlib
import importlib.util
import io
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock, patch

spec = importlib.util.spec_from_file_location('pdk_smoke', Path(__file__).with_name('pdk-smoke.py'))
smoke = importlib.util.module_from_spec(spec)
spec.loader.exec_module(smoke)


class SmokeTest(unittest.TestCase):
    def test_records_failed_start_then_runs_the_next_bench(self):
        for failed_start in [FileNotFoundError(), Mock()]:
            with self.subTest(failed_start=failed_start), tempfile.TemporaryDirectory() as tmp:
                tech = Path(tmp, 'test-kit', 'libs.tech', 'xschem')
                tech.mkdir(parents=True)
                for name in ['one.sch', 'two.sch']:
                    (tech / name).write_text('.op\n')

                server = Mock()
                output = io.StringIO()
                responses = [io.BytesIO(b'{"runId": "test-run"}'), io.BytesIO(b'No. Points: 1\n')]
                url = 'http://127.0.0.1:1234/?token=test'
                startup_lines = [url] if isinstance(failed_start, Exception) else ['', url]
                with (
                    patch.dict(smoke.os.environ, PDK_ROOT=tmp),
                    patch.object(smoke.subprocess, 'Popen', side_effect=[failed_start, server]) as start,
                    patch.object(smoke, 'startup_line', side_effect=startup_lines),
                    patch.object(smoke, 'urlopen', side_effect=responses),
                    patch('sys.argv', ['pdk-smoke.py', 'test-kit']),
                    contextlib.redirect_stdout(output),
                ):
                    self.assertEqual(smoke.main(), 1)
                self.assertEqual(start.call_count, 2)
                self.assertIn('| test-kit | one.sch | local server did not start |', output.getvalue())
                self.assertIn('| test-kit | two.sch | pass |', output.getvalue())

    def test_startup_timeout_with_partial_output(self):
        read_fd, write_fd = os.pipe()
        with os.fdopen(read_fd, 'rb') as stream, os.fdopen(write_fd, 'wb') as writer:
            writer.write(b'http://')
            writer.flush()
            self.assertEqual(smoke.startup_line(stream, .01), '')


if __name__ == '__main__':
    unittest.main()
