"""Exercise the actual Sync detector with a deterministic clock and Firefox replies."""
from contextlib import redirect_stderr
from io import StringIO
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, call, patch

from firefox import DriverError
import settings_sync as sync


STORE = 'private-store'
DIRECT = ['http://private.test/control-download', -1, STORE]
BLOCKED = ['http://private.test/missing-proxy', -1, STORE]
OTHER = [BLOCKED[0] + '?unrelated', -1, STORE]
OFFICE = dict(name='Office', unconfigured=True)


class SyncDownloads(unittest.TestCase):
    def setUp(self):
        self.b = Mock(ui='settings')
        self.lab = Mock()
        self.lab.url.side_effect = lambda host, path: 'http://private.test/' + path
        self.lab.hits.return_value = []
        self.now = 0
        self.clock = SimpleNamespace(monotonic=lambda: self.now, sleep=Mock(side_effect=self.advance))
        self.enterContext(patch.object(sync, 'time', self.clock))
        self.log = self.enterContext(redirect_stderr(StringIO()))
        self.download = self.enterContext(patch.object(sync, 'download_result', return_value=(False, 'private-error')))
        self.check = Mock()

    def advance(self, seconds):
        self.now += seconds

    def blocked(self, profiles=(OFFICE,)):
        sync.blocked_download(self.b, 'win', self.lab, STORE, profiles, self.check)

    def test_control_then_immediate_block(self):
        history = Mock()
        history.attach_mock(self.b.evaluate, 'evaluate')
        history.attach_mock(self.download, 'download')
        self.b.evaluate.side_effect = [True, [DIRECT], [DIRECT, BLOCKED]]
        self.lab.hits.side_effect = [[dict(endpoint='direct')], []]
        self.download.side_effect = [(True, '<title>direct</title>'), (False, 'private-error')]
        sync.control_download(self.b, 'win', self.lab, STORE)
        self.blocked()
        self.assertEqual([c[0] for c in history.mock_calls],
                         ['evaluate', 'download', 'evaluate', 'download', 'evaluate'])
        self.assertIn('onBeforeRequest.addListener', history.mock_calls[0].args[1])
        self.assertNotIn('blocking', history.mock_calls[0].args[1])
        self.assertEqual(self.download.call_args_list, [call(self.b, 'win', row[0], STORE, False)
                                                       for row in (DIRECT, BLOCKED)])
        self.clock.sleep.assert_not_called()
        self.assertEqual(self.log.getvalue().count('immediate'), 2)
        self.assertTrue(self.check.call_args.args[0])

    def test_delayed_callback_never_replays_download(self):
        self.b.evaluate.side_effect = [[DIRECT], [DIRECT, OTHER], [DIRECT, OTHER, BLOCKED]]
        self.blocked()
        self.download.assert_called_once_with(self.b, 'win', BLOCKED[0], STORE, False)
        self.assertEqual(self.clock.sleep.call_args_list, [call(.01), call(.01)])
        self.assertEqual([c.kwargs['deadline'] for c in self.b.evaluate.call_args_list], [1, 1, 1])
        self.assertTrue(self.check.call_args.args[0])
        self.assertIn('delayed', self.log.getvalue())

    def test_each_download_has_its_own_deadline(self):
        def replies(context, expression, *, deadline=None):
            if deadline is None:
                return True
            self.advance(.7)
            return [DIRECT] if deadline == 1 else [DIRECT, BLOCKED]

        self.b.evaluate.side_effect = replies
        self.lab.hits.side_effect = [[dict(endpoint='direct')], []]
        self.download.side_effect = [(True, '<title>direct</title>'), (False, 'private-error')]
        sync.control_download(self.b, 'win', self.lab, STORE)
        self.blocked()
        self.assertEqual(self.b.evaluate.call_args.kwargs['deadline'], 1.7)
        self.assertTrue(self.check.call_args.args[0])

    def test_missing_or_unrelated_expires(self):
        for rows in ([DIRECT], [DIRECT, OTHER]):
            with self.subTest(rows=rows):
                start = self.now
                self.download.reset_mock()
                self.b.evaluate.return_value = rows
                with self.assertRaisesRegex(AssertionError, 'missing'):
                    self.blocked()
                self.assertAlmostEqual(self.now - start, 1)
                self.download.assert_called_once()
                self.check.assert_not_called()
        self.assertNotIn('private', self.log.getvalue())

    def test_control_needs_its_own_callback(self):
        self.b.evaluate.return_value = []
        self.download.return_value = (True, '<title>direct</title>')
        self.lab.hits.return_value = [dict(endpoint='direct')]
        with self.assertRaisesRegex(AssertionError, 'control.*missing'):
            sync.control_download(self.b, 'win', self.lab, STORE)
        self.download.assert_called_once()
        self.assertAlmostEqual(self.now, 1)

    def test_invalid_evidence_fails_immediately(self):
        for rows, reason in (
                (None, 'malformed'), ({}, 'malformed'), ([DIRECT, None], 'malformed'),
                ([DIRECT, BLOCKED[:2]], 'malformed'),
                ([DIRECT, [BLOCKED[0], -1.0, STORE]], 'malformed'),
                ([DIRECT, [BLOCKED[0], False, STORE]], 'malformed'),
                ([DIRECT, [BLOCKED[0], -1, None]], 'malformed'),
                ([DIRECT, [BLOCKED[0], 0, STORE]], 'wrong-tab'),
                ([DIRECT, [BLOCKED[0], -1, 'other-private']], 'wrong-store'),
                ([DIRECT, BLOCKED, BLOCKED], 'duplicate'),
                ([DIRECT, BLOCKED, [BLOCKED[0], -1, 'other-private']], 'duplicate'),
                ([DIRECT, DIRECT, BLOCKED], 'duplicate'),
                ([[DIRECT[0], 42, STORE], BLOCKED], 'wrong-tab-control'),
                ([BLOCKED], 'missing-control')):
            with self.subTest(rows=rows):
                self.b.evaluate.reset_mock()
                self.b.evaluate.return_value = rows
                with self.assertRaisesRegex(AssertionError, reason) as failure:
                    self.blocked()
                self.b.evaluate.assert_called_once()
                self.assertNotIn('private', str(failure.exception))
        self.clock.sleep.assert_not_called()
        self.assertNotIn('private', self.log.getvalue())

    def test_command_failure_is_terminal(self):
        for error in (DriverError('private evaluation failed'), TimeoutError('private driver timeout')):
            with self.subTest(error=error):
                self.b.evaluate.reset_mock()
                self.b.evaluate.side_effect = [error, [DIRECT, BLOCKED]]
                with self.assertRaises(type(error)) as failure:
                    self.blocked()
                self.assertIs(failure.exception, error)
                self.b.evaluate.assert_called_once()
        self.clock.sleep.assert_not_called()
        self.assertEqual(self.log.getvalue().count('command-error'), 2)
        self.assertNotIn('private', self.log.getvalue())

    def test_late_reply_cannot_extend_deadline(self):
        def late(*args, deadline):
            self.assertEqual(deadline, 1)
            self.advance(1.001)
            return [DIRECT, BLOCKED]

        self.b.evaluate.side_effect = late
        with self.assertRaisesRegex(AssertionError, 'deadline'):
            self.blocked()
        self.b.evaluate.assert_called_once()
        self.clock.sleep.assert_not_called()

    def test_control_requires_success_content_and_one_hit(self):
        for success, body, count in ((False, '<title>direct</title>', 1), (True, 'private', 1),
                                     (True, '<title>direct</title>', 0), (True, '<title>direct</title>', 2)):
            with self.subTest(success=success, body=body, count=count):
                self.b.evaluate.side_effect = [True, [DIRECT]]
                self.download.return_value = (success, body)
                self.lab.hits.return_value = [dict(endpoint='direct')] * count
                with self.assertRaisesRegex(AssertionError, 'positive control'):
                    sync.control_download(self.b, 'win', self.lab, STORE)

    def test_block_requires_all_network_evidence(self):
        for result, hits, profiles in (
                ((True, 'no title'), [], [OFFICE]), ((None, 'private'), [], [OFFICE]),
                ((False, '<title>proxy</title>'), [], [OFFICE]),
                ((False, 'private'), [dict(endpoint='direct')], [OFFICE]),
                ((False, 'private'), [dict(endpoint='A')], [OFFICE]),
                ((False, 'private'), [], [dict(name='Office')]),
                ((False, 'private'), [], [dict(name='Other', unconfigured=True)])):
            with self.subTest(result=result, hits=hits, profiles=profiles):
                self.b.evaluate.return_value = [DIRECT, BLOCKED]
                self.download.return_value = result
                self.lab.hits.return_value = hits
                self.check.reset_mock()
                self.blocked(profiles)
                self.check.assert_called_once()
                self.assertFalse(self.check.call_args.args[0])
        self.assertNotIn('private', self.log.getvalue())
