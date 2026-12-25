"""Guards for the manual diagnostic, independent of installed Firefox versions."""
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path
import unittest
from unittest.mock import patch

from test_startup import Launch


class ComparisonTests(unittest.TestCase):
    def test_comparison_is_manual_read_only_and_bounded(self):
        workflow = (Path(__file__).resolve().parents[2] /
                    ".github/workflows/firefox-startup.yml").read_text(encoding="utf-8")
        self.assertIn("on:\n  workflow_dispatch:", workflow)
        for event in ("push:", "pull_request:", "schedule:", "workflow_call:", "secrets.", "contents: write"):
            self.assertNotIn(event, workflow)
        for guard in ("contents: read", "persist-credentials: false", "fail-fast: false",
                      "worker: [1, 2, 3, 4]", "timeout-minutes:", "windows-2025", "startup_comparison.py"):
            self.assertIn(guard, workflow)

    def test_order_is_balanced_in_every_block(self):
        import startup_comparison as comparison
        orders = []
        for worker in range(1, 5):
            order = list(comparison.order(worker))
            self.assertEqual(len(order), 64)
            self.assertEqual(order, list(comparison.order(worker)))
            for start in range(0, 64, 8):
                self.assertEqual(sorted(order[start:start + 8]), [0] * 4 + [2] * 4)
            self.assertNotIn(order, orders)
            orders.append(order)

    def test_comparison_applies_one_pause_and_restores_the_launcher(self):
        import startup_comparison as comparison
        for pause in (0, 2):
            attempts = []
            with comparison.timing(pause, attempts):
                trial = Launch()
                trial.run()
            self.assertEqual(trial.connections, [pause])
            self.assertEqual(len(attempts), 1)
            self.assertTrue(attempts[0]["ok"])
        original = Launch()
        original.run()
        self.assertEqual(original.connections, [2])

    def test_comparison_retains_errors_and_finishes_the_pair(self):
        import startup_comparison as comparison
        ready = dict(attempts=[dict(ok=True)])
        recovered = dict(attempts=[dict(ok=False), dict(ok=True)])
        error = dict(attempts=[{}], error="TimeoutError")
        output = StringIO()
        with patch.object(comparison, "observe", side_effect=[error, recovered] + [ready] * 14) as observe:
            with redirect_stdout(output), self.assertRaises(SystemExit) as failure:
                comparison.compare("firefox", 1, pairs=8)
        self.assertNotEqual(failure.exception.code, 0)
        self.assertEqual(observe.call_count, 16)
        self.assertEqual(output.getvalue().count("PAIR "), 16)
        self.assertIn("TimeoutError", output.getvalue())
        with patch.object(comparison, "observe", return_value=error) as observe:
            with redirect_stdout(StringIO()), self.assertRaises(SystemExit):
                comparison.compare("firefox", 1)
        self.assertEqual(observe.call_count, 4)
        with patch.object(comparison, "observe", return_value=ready) as observe:
            with redirect_stdout(StringIO()):
                comparison.compare("firefox", 2)
            self.assertEqual(observe.call_count, 128)
            for i in range(0, 128, 2):
                self.assertEqual(sorted(call.args[1] for call in observe.call_args_list[i:i+2]), [0, 2])
