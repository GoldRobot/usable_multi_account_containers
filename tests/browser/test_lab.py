"""Sensor self-checks. These do not imply that Firefox was tested."""
import http.client
import json
import socket
import struct
import unittest
from types import SimpleNamespace

from lab import Lab, IP, dns_answer, until
from scenarios import audit


class Tests(unittest.TestCase):
    def test_detectors(self):
        for protocol in ("http", "socks4", "socks5"):
            with self.subTest(protocol=protocol), Lab() as lab:
                lab.start(protocol=protocol)
                lab.controls()
                self.assertEqual(len(lab.hits(kind="request", path="calibrate")), 5)
                lab.record("runner", "browser-calibrated")
                with socket.create_connection((IP, lab.port("direct")), 3):
                    until(lambda: len(lab.hits(endpoint="direct", kind="accept")) == 2, "bare TCP")
                with self.assertRaisesRegex(AssertionError, "Direct socket"):
                    audit(lab, SimpleNamespace(normal=False, case="navigate"))

    def test_doh(self):
        lab = Lab()
        host = lab.hosts["a"]
        q = b"".join(bytes([len(part)]) + part.encode() for part in host.split(".")) + bytes(1)
        answer = dns_answer(struct.pack(">6H", 1, 0x100, 1, 0, 0, 0) + q + struct.pack(">HH",1,1), lab)
        self.assertEqual(answer[-4:], socket.inet_aton(IP))
        self.assertEqual(len(lab.hits(kind="lookup", host=host)), 1)

    def test_stalled_socket(self):
        with Lab() as lab:
            lab.start()
            c = http.client.HTTPConnection(IP, lab.port("A"), timeout=3)
            c.request("GET", lab.url("stall","stall"))
            until(lambda: "stall" in lab.active, "socket open")
            c.close()
            until(lambda: lab.hits(kind="closed", stage="stall"), "socket closed")
            self.assertNotIn("stall", lab.active)

    def test_redaction(self):
        with Lab() as lab:
            lab.start()
            lab.require_auth = True
            for key, label in lab.auth.items():
                c = http.client.HTTPConnection(IP, lab.port("A"), timeout=3)
                c.request("GET", lab.url("a","home"), headers={"Proxy-Authorization":key})
                c.getresponse().read()
                c.close()
                self.assertTrue(lab.hits(account=label, path="home"))
            dump = json.dumps(lab.events)
            for pair in lab.accounts.values():
                for field in pair:
                    self.assertNotIn(field, dump)
            for key in lab.auth:
                self.assertNotIn(key, dump)


if __name__ == "__main__":
    unittest.main()
