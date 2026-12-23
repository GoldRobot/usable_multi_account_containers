"""Loopback SOCKS negotiation for the fixture's HTTP origin, never a forwarder."""
import socket
import struct
from lab import IP, require


def read_id(f):
    result = b""
    for _ in range(256):
        c = f.read(1)
        if c == b"\x00":
            return result
        if not c:
            break
        result += c
    raise ValueError()


def receive(f, send, lab, name):
    """Return only the account label, after validating destination and DNS mode."""
    label = None
    if lab.protocol == "socks4":
        head = f.read(8)
        if len(head) != 8 or head[:2] != b"\x04\x01" or head[4:7] != bytes(3) or head[7] == 0:
            lab.record(name, "bad-socks4a")
            return False, None
        port = struct.unpack(">H", head[2:4])[0]
        user = read_id(f)
        if user:
            label = next((k for k, v in lab.accounts.items() if v[0].encode() == user), "wrong")
        host = read_id(f).decode("ascii")
        success = b"\0\x5a" + bytes(6)
    else:
        if f.read(1) != b"\x05":
            return False, None
        methods = f.read(f.read(1)[0])
        method = 2 if lab.require_auth else 0
        if method not in methods:
            lab.record(name, "bad-socks5-method")
            send(b"\x05\xff")
            return False, None
        send(bytes([5, method]))
        if method:
            if f.read(1) != b"\x01":
                return False, None
            pair = tuple(f.read(f.read(1)[0]).decode("ascii") for _ in range(2))
            label = next((k for k, v in lab.accounts.items() if v == pair), "wrong")
            if label == "wrong":
                lab.record(name, "bad-socks5-auth")
                send(b"\x01\x01")
                return False, None
            send(b"\x01\x00")
        if f.read(4) != b"\x05\x01\x00\x03":
            lab.record(name, "bad-socks5-dns")
            return False, None
        host = f.read(f.read(1)[0]).decode("ascii")
        port = struct.unpack(">H", f.read(2))[0]
        success = b"\x05\x00\x00\x01" + socket.inet_aton(IP) + struct.pack(">H", port)
    if host not in lab.hosts.values() or port != lab.port("direct") or (lab.require_auth and not label):
        return False, None
    lab.record(name, "handshake", account=label, host=host)
    send(success)
    return True, label


def calibrate(host, port, lab):
    encoded = lab.hosts["control"].encode()
    target = struct.pack(">H", lab.port("direct"))
    with socket.create_connection((host, port), timeout=5) as sock, sock.makefile("rb") as f:
        if lab.protocol == "socks4":
            sock.sendall(b"\x04\x01" + target + b"\x00\x00\x00\x01\x00" + encoded + b"\x00")
            require(f.read(8)[:2] == b"\x00\x5a", "SOCKS4a calibration")
        else:
            sock.sendall(b"\x05\x01\x00")
            require(f.read(2) == b"\x05\x00", "SOCKS5 methods")
            sock.sendall(b"\x05\x01\x00\x03" + bytes([len(encoded)]) + encoded + target)
            require(f.read(10)[:2] == b"\x05\x00", "SOCKS5 calibration")
        sock.sendall(b"GET /calibrate HTTP/1.1\r\nHost: " + encoded + b"\r\nConnection: close\r\n\r\n")
        require(b"200 OK" in f.readline(), "SOCKS calibration response")
