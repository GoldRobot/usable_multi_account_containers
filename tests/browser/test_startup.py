"""Exercise the real launcher with scripted Firefox processes and BiDi replies."""
from contextlib import nullcontext, redirect_stderr
from io import StringIO
import json
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

import firefox


READY = [{"context": "private-id", "url": "about:blank"}]
NULL = [{"context": None, "url": "https://private.test/"}]


class Launch:
    """One caller of browser_process. Repeat the last scripted value until timeout."""
    def __init__(self, *trees, documents=(True,), recover=False, exit_code=0):
        self.trees = list(trees or [READY])
        self.documents = list(documents)
        self.recover = recover
        self.exit_code = exit_code
        self.processes = []
        self.commands = []
        self.sleeps = []
        self.output = StringIO()
        self.now = 0
        self.bodies = 0

    def sleep(self, seconds):
        self.sleeps.append(seconds)
        self.now += seconds

    def start(self, command, **options):
        if self.processes and self.processes[-1].poll() is None:
            raise AssertionError("Previous Firefox still running")
        if self.processes and self.recover:
            self.trees = [READY]
        profile = Path(command[command.index("--profile") + 1])
        (profile / "WebDriverBiDiServer.json").write_text('{"ws_port": 9000}')
        proc = Mock()
        proc.poll.return_value = None

        def wait(timeout):
            proc.poll.return_value = self.exit_code
            return self.exit_code
        proc.wait.side_effect = wait
        self.processes.append(proc)
        return proc

    def reply(self, timeout):
        command = json.loads(self.socket.send.call_args.args[0])
        method = command["method"]
        self.commands.append(method)

        def sample(values):
            value = values.pop(0) if len(values) > 1 else values[0]
            if isinstance(value, Exception):
                raise value
            return value

        if method == "session.new":
            result = {"capabilities": {}}
        elif method == "browsingContext.getTree":
            result = {"contexts": sample(self.trees)}
        elif method == "script.evaluate":
            self.probe = command["params"]
            result = {"type": "success", "result": {"value": json.dumps(sample(self.documents))}}
        elif method == "browser.close":
            result = {}
        else:
            raise AssertionError("Unexpected startup command " + method)
        return json.dumps({"id": command["id"], "type": "success", "result": result})

    def run(self, *, windows=True, restart=False, failure=None):
        clock = SimpleNamespace(monotonic=lambda: self.now, sleep=self.sleep)
        system = SimpleNamespace(name="nt" if windows else "posix", environ={})
        self.socket = Mock()
        self.socket.recv.side_effect = self.reply
        with (tempfile.TemporaryDirectory() as directory,
              patch.object(firefox, "os", system), patch.object(firefox, "time", clock),
              patch("lab.time", clock), patch("diagnostics.time", clock),
              patch("firefox.subprocess.Popen", self.start),
              patch("firefox.connect", side_effect=lambda *a, **k: nullcontext(self.socket)),
              redirect_stderr(self.output),
              firefox.browser_process("firefox", Path(directory), "private-addon", restart=restart)):
            self.bodies += 1
            if failure:
                raise failure

    def reports(self):
        return [json.loads(line.removeprefix("Firefox startup ")) for line in
                self.output.getvalue().splitlines() if line.startswith("Firefox startup ")]


class StartupTests(unittest.TestCase):
    def test_fresh_launch_checks_document_without_fixed_delay(self):
        for windows in (True, False):
            with self.subTest(windows=windows):
                trial = Launch()
                trial.run(windows=windows)
                self.assertEqual(trial.sleeps, [])
                self.assertEqual(trial.commands, ["session.new", "browsingContext.getTree",
                                  "script.evaluate", "browsingContext.getTree", "browser.close"])
                self.assertEqual(trial.probe["target"], {"context": "private-id"})
                self.assertIn("document.readyState", trial.probe["expression"])
                self.assertIn("about:blank", trial.probe["expression"])
                self.assertEqual(trial.bodies, 1)
                self.assertEqual(trial.reports()[0]["result"], "ready")

    def test_transient_empty_and_null_are_distinct(self):
        for tree, label in (([], "empty"), (NULL, "null")):
            with self.subTest(label=label):
                trial = Launch(tree, READY)
                trial.run()
                self.assertEqual(len(trial.processes), 1)
                report, = trial.reports()
                self.assertEqual((report["first"], report["last"]), (label, "id"))
                self.assertGreater(report["elapsed_ms"], 0)
                self.assertEqual(report["samples"], 2)

    def test_persistent_miss_recovers_before_setup_once(self):
        for tree in ([], NULL):
            with self.subTest(tree=tree):
                trial = Launch(tree, recover=True)
                trial.run()
                self.assertEqual(len(trial.processes), 2)
                self.assertEqual(trial.bodies, 1)
                self.assertEqual(trial.commands.count("browser.close"), 2)
                first, second = trial.reports()
                self.assertEqual(first["result"], "relaunch")
                self.assertGreater(first["samples"], 1)
                self.assertLessEqual(first["elapsed_ms"], 1000)
                self.assertEqual((second["attempt"], second["result"]), (2, "recovered"))
                self.assertNotIn("private", trial.output.getvalue())

    def test_five_misses_stop_the_trial(self):
        trial = Launch(NULL + READY)
        with self.assertRaises(AssertionError):
            trial.run()
        self.assertEqual((len(trial.processes), trial.bodies), (5, 0))
        self.assertNotIn("script.evaluate", trial.commands)
        self.assertEqual([r["result"] for r in trial.reports()], ["relaunch"] * 4 + ["exhausted"])
        self.assertNotIn("private", trial.output.getvalue())

    def test_restart_waits_without_relaunching(self):
        trial = Launch(NULL, [], READY)
        trial.run(restart=True)
        self.assertEqual((len(trial.processes), trial.bodies), (1, 1))
        self.assertEqual(trial.reports()[0]["mode"], "restart")
        self.assertNotIn("about:blank", trial.probe["expression"])
        for windows, restart in ((True, True), (False, True), (False, False)):
            with self.subTest(windows=windows, restart=restart):
                trial = Launch(NULL)
                with self.assertRaises(AssertionError):
                    trial.run(windows=windows, restart=restart)
                self.assertEqual((len(trial.processes), trial.bodies), (1, 0))
                if windows:
                    self.assertGreaterEqual(trial.now, 15)

    def test_document_must_be_readable_and_stable(self):
        trial = Launch(documents=(False, True))
        trial.run()
        self.assertEqual(trial.commands.count("script.evaluate"), 2)
        for trial in (Launch(documents=(False,)), Launch(documents=("private",)), Launch(READY, []),
                      Launch(READY, [{"context": "different"}])):
            with self.assertRaises(AssertionError):
                trial.run()
            self.assertEqual((len(trial.processes), trial.bodies), (1, 0))
            self.assertEqual(trial.reports()[0]["result"], "failed")

    def test_invalid_replies_and_command_errors_never_relaunch(self):
        for tree in ([{}], [{"context": ""}], [{"context": 7}], None):
            with self.subTest(tree=tree):
                trial = Launch(tree)
                with self.assertRaises(AssertionError):
                    trial.run()
                self.assertEqual((len(trial.processes), trial.bodies), (1, 0))
        for error in (TimeoutError("private"), firefox.DriverError("private")):
            for trial in (Launch(error), Launch(documents=(error,))):
                with self.assertRaises(type(error)):
                    trial.run()
                self.assertEqual((len(trial.processes), trial.bodies), (1, 0))
                self.assertNotIn("private", trial.output.getvalue())

    def test_failure_after_setup_never_relaunches(self):
        trial = Launch()
        with self.assertRaisesRegex(AssertionError, "functional failure"):
            trial.run(failure=AssertionError("functional failure"))
        self.assertEqual((len(trial.processes), trial.bodies), (1, 1))
        self.assertEqual(trial.reports()[0]["result"], "ready")
        self.assertIn('"phase":"setup"', trial.output.getvalue())

    def test_bad_exit_never_starts_another_process(self):
        for tree in (NULL, READY):
            with self.subTest(tree=tree):
                trial = Launch(tree, recover=True, exit_code=1)
                with self.assertRaisesRegex(AssertionError, "exit cleanly"):
                    trial.run()
                self.assertEqual(len(trial.processes), 1)
                self.assertEqual(trial.bodies, int(tree == READY))

    def test_session_failure_keeps_startup_evidence(self):
        trial = Launch()
        with patch.object(firefox.Browser, "call", side_effect=TimeoutError("private")):
            with self.assertRaises(TimeoutError):
                trial.run()
        self.assertEqual((len(trial.processes), trial.bodies), (1, 0))
        report, = trial.reports()
        self.assertEqual((report["attempt"], report["samples"], report["result"]), (1, 0, "failed"))
        self.assertNotIn("private", trial.output.getvalue())
