"""Deterministic controls for the same driver and checks used by the Firefox trials."""
from contextlib import redirect_stderr
from io import StringIO
import json
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

from firefox import Browser, DriverError
from lab import Lab
import release_trials
import scenarios


class DriverTests(unittest.TestCase):
    def driver(self, error, message):
        socket = Mock()
        socket.recv.return_value = json.dumps(dict(id=1, type='error', error=error, message=message))
        return Browser(socket, Lab(), 'trial')

    def test_only_known_navigation_aborts(self):
        for code in ('NS_ERROR_ABORT', 'NS_BINDING_ABORTED'):
            b = self.driver('unknown error', 'Navigation failed ' + code)
            b.go('source', 'http://a.test/', 'none')
            self.assertEqual([e['code'] for e in b.lab.hits(kind='navigate-interrupted')], [code])
            b.socket.send.assert_called_once()
            with self.assertRaises(DriverError):
                self.driver('unknown error', code).go('source', 'http://a.test/')

    def test_unrelated_driver_errors_fail_immediately(self):
        for error, detail in [('no such frame', 'NS_ERROR_ABORT'), ('invalid argument', 'secret'),
                              ('unknown error', 'NS_ERROR_ABORTED'), ('unknown error', 'transport'),
                              ('unknown error', 'http://a.test/NS_ERROR_ABORT')]:
            with self.subTest(error=error, detail=detail):
                b = self.driver(error, detail)
                with self.assertRaises(DriverError) as raised:
                    b.go('source', 'http://a.test/', 'none')
                self.assertNotIn('secret', str(raised.exception))
                self.assertFalse(b.lab.hits(kind='navigate-interrupted'))
                b.socket.send.assert_called_once()

    def test_ready_source_and_immediate_navigation(self):
        b = Browser(None, Lab(), 'trial')
        b.ui = 'settings'
        b.new = Mock(return_value='new')
        b.evaluate = Mock(side_effect=[False, True, False, True, True])
        with patch('lab.time.sleep'):
            self.assertEqual(b.new_source(), 'new')
        self.assertEqual([c.args[0] for c in b.evaluate.call_args_list],
                         ['new', 'new', 'settings', 'new', 'settings'])
        b.new.assert_called_once()
        self.assertIn('native', release_trials.CASES)
        self.assertIn('native --immediate', release_trials.CASES)

    def test_native_variants_check_both_destinations(self):
        for immediate in (False, True):
            with self.subTest(immediate=immediate):
                b = Mock(stores={'A': 'store-A', 'B': 'store-B'})
                lab = Lab()
                lab.port = lambda _: 1234
                local = dict(host=lab.hosts['a'], enabled=True, target='store-A')
                def message(op, **extra):
                    if op == 'state':
                        return dict(associations=associations, settings=dict(assignments=[local]))
                    return dict(routes=[dict(target=b.stores[owner], native=bool(associations), blocked=False)])
                b.message.side_effect = message
                for path, owner in [('native', 'B'), ('restored', 'A')]:
                    associations = [dict(site=local['host'], cookieStoreId='store-B')] if owner == 'B' else []
                    lab.record(owner, 'request', path=path)
                    b.evaluate.return_value = owner
                    with patch.object(scenarios, 'tab_for', return_value=(2, 'doc')) as tab:
                        scenarios.check_priority(b, lab, path, owner, immediate=immediate)
                    tab.assert_called_once_with(b, lab.url('a', path), owner, foreground=True)
                    b.go.assert_called_with((b.new if immediate else b.new_source).return_value,
                                            lab.url('a', path), 'none')
                self.assertEqual((b.new.call_count, b.new_source.call_count),
                                 (2, 0) if immediate else (0, 2))

    def test_failure_evidence_is_bounded_and_redacted(self):
        b = self.driver('unknown error', 'NS_ERROR_ABORT secret')
        lab = b.lab
        for i in range(150):
            lab.record('A', 'request', path='secret', host='secret', cookie='secret', account='secret')
        lab.record('B', 'request', path='land', host='secret', headers='secret')
        output = StringIO()
        with redirect_stderr(output), self.assertRaisesRegex(AssertionError, 'original failure'):
            with b.trace:
                b.trace.phase = 'navigation'
                b.go('source', 'http://secret.test/', 'none')
                b.ui = 'settings'
                b.evaluate = Mock(side_effect=RuntimeError('observer secret'))
                raise AssertionError('original failure secret')
        log = output.getvalue()
        self.assertNotIn('secret', log)
        self.assertIn('NS_ERROR_ABORT', log)
        self.assertIn('land', log)
        self.assertIn('navigation', log)
        self.assertLess(len(log), 8192)

    def test_startup_setup_and_navigation_are_distinct(self):
        for phase in ('startup', 'setup', 'navigation'):
            with self.subTest(phase=phase):
                b = Browser(Mock(), Lab(), 'trial')
                b.socket.recv.side_effect = TimeoutError('secret')
                output = StringIO()
                with redirect_stderr(output), self.assertRaises(TimeoutError):
                    with b.trace:
                        if phase != 'startup':
                            b.trace.phase = phase
                        b.tabs()
                self.assertIn(phase, output.getvalue())
                self.assertIn('browsingContext.getTree', output.getvalue())
                self.assertNotIn('secret', output.getvalue())
                b.socket.recv.assert_called_once_with(timeout=20)

    def test_redirect_milestones(self):
        a, b = ('A', 'a', 'redirect'), ('B', 'b', 'land')
        for sequence, redirects, ok in [
            ([a, b], [True], True), ([], [], False), ([a], [True], False),
            ([b], [True], False), ([b, a], [True], False), ([a, b, b], [True], False),
            ([a, a, b], [True], False), ([a, b], [False], False), ([a, b], [], False),
            ([a, b], [True, True], False), ([a, ('A', 'b', 'land')], [True], False),
            ([('direct', 'a', 'redirect'), b], [True], False)
        ]:
            with self.subTest(sequence=sequence, redirects=redirects):
                lab = Lab()
                for endpoint, host, path in sequence:
                    lab.record(endpoint, 'request', host=lab.hosts[host], path=path, method='GET')
                args = SimpleNamespace(normal=False, default_c=False)
                if ok:
                    scenarios.check_redirect(lab, args, redirects)
                else:
                    with self.assertRaises(AssertionError):
                        scenarios.check_redirect(lab, args, redirects)
