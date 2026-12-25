"""Exercise the real launcher with scripted Firefox processes and BiDi replies."""
from contextlib import nullcontext, redirect_stderr
from io import StringIO
import json
from pathlib import Path
import subprocess
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

import diagnostics
import firefox


READY = [{"context": "private-id", "url": "about:blank"}]
NULL = [{"context": None, "url": "https://private.test/"}]
CHROME = [{"context": "private-window", "url": "chrome://browser/content/browser.xhtml"}]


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
        self.connections = []
        self.ports = []
        self.chrome = []
        self.observation = None
        self.connection_error = None
        self.environ = {}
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

    def connect(self, *args, **kwargs):
        self.connections.append(self.now)
        if self.connection_error:
            raise self.connection_error
        return nullcontext(self.socket)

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
        elif method == "browsingContext.getTree" and command["params"].get("moz:scope") == "chrome":
            result = {"contexts": self.chrome}
        elif method == "browsingContext.getTree":
            result = {"contexts": sample(self.trees)}
        elif method == "script.evaluate" and command["params"]["target"]["context"] == "private-window":
            self.window_expression = command["params"]["expression"]
            result = {"type": "success", "result": {"value": json.dumps(sample([self.observation]))}}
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
        system = SimpleNamespace(name="nt" if windows else "posix", environ=self.environ)
        read = Path.read_bytes

        def port(path):
            self.ports.append(self.now)
            return read(path)

        self.socket = Mock()
        self.socket.recv.side_effect = self.reply
        with (tempfile.TemporaryDirectory() as directory,
              patch.object(firefox, "os", system), patch.object(firefox, "time", clock),
              patch("lab.time", clock), patch("diagnostics.time", clock),
              patch("firefox.subprocess.Popen", self.start),
              patch.object(Path, "read_bytes", port),
              patch("firefox.connect", side_effect=self.connect),
              redirect_stderr(self.output),
              firefox.browser_process("firefox", Path(directory), "private-addon", restart=restart)):
            self.bodies += 1
            if failure:
                raise failure

    def reports(self):
        return [json.loads(line.removeprefix("Firefox startup ")) for line in
                self.output.getvalue().splitlines() if line.startswith("Firefox startup ")]

    def reliability(self):
        summary, = [json.loads(line.removeprefix("Firefox reliability ")) for line in
                    self.output.getvalue().splitlines() if line.startswith("Firefox reliability ")]
        return summary


class StartupTests(unittest.TestCase):
    def watch_windows_output(self, trial, *, fail_spawn=False):
        trial.environ = {"MOZ_LOG": "private", "MOZ_LOG_FILE": "private", "KEEP": "yes"}
        start, connect = trial.start, trial.connect
        streams = []

        def capture(command, **options):
            profile = Path(command[command.index("--profile") + 1])
            out, err = options["stdout"], options["stderr"]
            self.assertNotEqual(out, subprocess.DEVNULL)
            self.assertNotEqual(err, subprocess.DEVNULL)
            self.assertFalse(Path(out.name).samefile(err.name))
            self.assertEqual(options["env"], {"KEEP": "yes", "MOZ_REMOTE_ALLOW_SYSTEM_ACCESS": "1"})
            self.assertNotIn("stdin", options)
            for previous in streams:
                self.assertFalse(Path(previous.name).exists())
            for stream in (out, err):
                self.assertFalse(Path(stream.name).is_relative_to(profile))
                stream.write(b"private Firefox output")
                streams.append(stream)
            if fail_spawn:
                raise OSError("private spawn error")
            return start(command, **options)

        def connected(*args, **kwargs):
            for stream in streams[-2:]:
                self.assertTrue(stream.closed)
                self.assertTrue(Path(stream.name).is_file())
            return connect(*args, **kwargs)

        trial.start, trial.connect = capture, connected
        return streams

    def check_output_removed(self, trial, streams, attempts):
        self.assertEqual(len(streams), 2 * attempts)
        for stream in streams:
            self.assertTrue(stream.closed)
            self.assertFalse(Path(stream.name).exists())
        self.assertNotIn("private", trial.output.getvalue())
        self.assertEqual(trial.environ["MOZ_LOG"], "private")

    def test_windows_output_is_disposable_per_process(self):
        for restart in (False, True):
            with self.subTest(restart=restart):
                trial = Launch() if restart else Launch(NULL, recover=True)
                streams = self.watch_windows_output(trial)
                trial.run(restart=restart)
                self.check_output_removed(trial, streams, 1 if restart else 2)
                self.assertEqual(trial.bodies, 1)

    def test_windows_output_cleanup_on_error(self):
        for stage in ("spawn", "connect"):
            with self.subTest(stage=stage):
                trial = Launch()
                streams = self.watch_windows_output(trial, fail_spawn=stage == "spawn")
                trial.connection_error = TimeoutError("private connection error")
                with self.assertRaisesRegex(OSError, "spawn" if stage == "spawn" else "connection"):
                    trial.run()
                self.check_output_removed(trial, streams, 1)
                self.assertEqual(trial.reports()[0]["stage"], stage)
                self.assertEqual(trial.reliability()["failed"], 1)
                self.assertEqual(trial.bodies, 0)

    def test_linux_keeps_null_output(self):
        for restart in (False, True):
            trial = Launch()
            trial.environ = {"MOZ_LOG": "inherited", "MOZ_LOG_FILE": "inherited"}
            trial.start = Mock(wraps=trial.start)
            trial.run(windows=False, restart=restart)
            trial.start.assert_called_once()
            options = trial.start.call_args.kwargs
            self.assertEqual((options["stdout"], options["stderr"]), (subprocess.DEVNULL,) * 2)
            self.assertEqual(options["env"], {**trial.environ, "MOZ_REMOTE_ALLOW_SYSTEM_ACCESS": "1"})

    def test_fresh_launch_checks_document_without_fixed_delay(self):
        trial = Launch()
        trial.run(windows=False)
        self.assertEqual(trial.sleeps, [])
        self.check_fresh_document(trial)

    def check_fresh_document(self, trial):
        self.assertEqual(trial.commands, ["session.new", "browsingContext.getTree",
                          "script.evaluate", "browsingContext.getTree", "browser.close"])
        self.assertEqual(trial.probe["target"], {"context": "private-id"})
        self.assertIn("document.readyState", trial.probe["expression"])
        self.assertIn("about:blank", trial.probe["expression"])
        self.assertEqual(trial.bodies, 1)
        self.assertEqual(trial.reports()[0]["result"], "ready")

    def test_windows_pause_follows_port_and_precedes_each_connection(self):
        trial = Launch()
        trial.run()
        self.check_fresh_document(trial)
        self.assertEqual((trial.ports, trial.sleeps, trial.connections), ([0], [2], [2]))
        for windows in (True, False):
            restart = Launch()
            restart.run(windows=windows, restart=True)
            self.assertEqual(restart.sleeps, [2] if windows else [])
            self.assertEqual(restart.connections, [2 if windows else 0])
        trial = Launch(NULL, recover=True)
        trial.run()
        self.assertEqual(len(trial.connections), 2)
        for opened, advertised in zip(trial.connections, trial.ports, strict=True):
            self.assertAlmostEqual(opened - advertised, 2)

    def test_transient_empty_and_null_are_distinct(self):
        for tree, label in (([], "empty"), (NULL, "null")):
            with self.subTest(label=label):
                trial = Launch(tree, READY)
                trial.run()
                self.assertEqual(len(trial.processes), 1)
                report, = trial.reports()
                self.assertEqual((report["first"], report["last"]), (label, "id"))
                self.assertEqual(report["elapsed_ms"], 2050)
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
                self.assertTrue(500 <= first["elapsed_ms"] - 2000 <= 550)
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
                    self.assertTrue(15 <= trial.now - trial.connections[0] <= 15.051)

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

    def test_only_confirmed_misses_collect_sanitized_window_state(self):
        trial = Launch(NULL, recover=True)
        trial.chrome = CHROME
        trial.observation = dict(initialized=True, frameLoader=True, remoteTab=False, embedded=False,
                                 windowGlobal=False, contentProcess="private-pid", frameSignal=True,
                                 url="private-url", title="private-title", extra={"key": "private-key"})
        trial.run()
        first, recovered = trial.reports()
        self.assertEqual(first["window"], dict(initialized=True, frameLoader=True, remoteTab=False,
                         embedded=False, windowGlobal=False, contentProcess=None, frameSignal=True))
        self.assertNotIn("window", recovered)
        self.assertNotIn("private", trial.output.getvalue())
        self.assertIn("currentWindowGlobal", trial.window_expression)
        self.assertIn("frameLoader", trial.window_expression)
        self.assertNotIn("browsingContext.create", trial.commands)
        self.assertEqual(trial.commands.count("script.evaluate"), 2)
        transient = Launch(NULL, READY)
        transient.chrome = CHROME
        transient.run()
        self.assertFalse(hasattr(transient, "window_expression"))
        self.assertNotIn("window", transient.reports()[0])

    def test_unavailable_observer_never_supplies_a_tab(self):
        for value in (None, "private", firefox.DriverError("private")):
            trial = Launch(NULL, recover=True)
            trial.chrome, trial.observation = CHROME, value
            trial.run()
            self.assertEqual(trial.reports()[0]["window"], "unavailable")
            self.assertEqual((len(trial.processes), trial.bodies), (2, 1))
            self.assertNotIn("private", trial.output.getvalue())
        restart = Launch(NULL)
        restart.chrome, restart.observation = CHROME, firefox.DriverError("private")
        with self.assertRaisesRegex(AssertionError, "no initial WebDriver context"):
            restart.run(restart=True)
        self.assertEqual(len(restart.processes), 1)
        self.assertNotIn("private", restart.output.getvalue())

    def test_connection_errors_are_terminal_and_separate(self):
        socket = Launch()
        socket.connection_error = TimeoutError("private")
        observation = Launch(NULL, recover=True)
        observation.chrome, observation.observation = CHROME, TimeoutError("private")
        for trial, stage in ((socket, "connect"), (observation, "observer"), (Launch(TimeoutError("private")), "tree")):
            with self.subTest(stage=stage), self.assertRaises(TimeoutError):
                trial.run()
            self.assertEqual((len(trial.processes), trial.bodies), (1, 0))
            self.assertNotIn("browser.close", trial.commands)
            self.assertNotIn("private", trial.output.getvalue())
            failure, = trial.reports()
            self.assertEqual((failure["stage"], failure["result"]), (stage, "failed"))
            self.assertEqual(trial.reliability(), dict(mode="fresh", sessions=1, first_failures=1,
                             replacements=0, recovered=0, connection_errors=1, exhausted=0, failed=1))
        bad = Launch(firefox.DriverError("private"))
        with self.assertRaises(firefox.DriverError):
            bad.run()
        self.assertEqual(bad.reliability()["connection_errors"], 0)

    def test_spawn_failure_does_not_count_an_unstarted_replacement(self):
        trial = Launch(NULL)
        start = trial.start

        def fail_second(*args, **kwargs):
            if trial.processes:
                raise OSError("private")
            return start(*args, **kwargs)

        trial.start = fail_second
        with self.assertRaises(OSError):
            trial.run()
        self.assertEqual((len(trial.processes), trial.bodies), (1, 0))
        self.assertEqual(trial.reports()[-1]["stage"], "spawn")
        self.assertEqual(trial.reliability(), dict(mode="fresh", sessions=1, first_failures=1,
                         replacements=0, recovered=0, connection_errors=0, exhausted=0, failed=1))
        self.assertNotIn("private", trial.output.getvalue())

    def test_reliability_counts_sessions_replacements_and_exhaustion(self):
        trial = Launch(NULL)
        with self.assertRaises(AssertionError):
            trial.run()
        self.assertEqual(trial.reliability(), dict(mode="fresh", sessions=1, first_failures=1,
                         replacements=4, recovered=0, connection_errors=0, exhausted=1, failed=1))
        self.assertEqual(len(trial.ports), 5)
        for opened, advertised in zip(trial.connections, trial.ports, strict=True):
            self.assertAlmostEqual(opened - advertised, 2)
        observed = Launch([], READY)
        observed.run()
        self.assertEqual(observed.reliability()["first_failures"], 0)
        recovered = Launch(NULL, recover=True)
        recovered.run()
        self.assertEqual(recovered.reliability(), dict(mode="fresh", sessions=1, first_failures=1,
                         replacements=1, recovered=1, connection_errors=0, exhausted=0, failed=0))
        restart = Launch(NULL)
        with self.assertRaises(AssertionError):
            restart.run(restart=True)
        self.assertEqual((restart.reliability()["mode"], restart.reliability()["replacements"]), ("restart", 0))
        lines = ["prefix " + line for t in (trial, observed, recovered, restart)
                 for line in t.output.getvalue().splitlines()]
        totals = diagnostics.startup_totals(lines)
        self.assertEqual(totals["fresh"], dict(sessions=3, first_failures=2, replacements=5,
                         recovered=1, connection_errors=0, exhausted=1, failed=1))
        self.assertEqual(totals["restart"], dict(sessions=1, first_failures=1, replacements=0,
                         recovered=0, connection_errors=0, exhausted=0, failed=1))
        self.assertNotIn("private", json.dumps(totals))
