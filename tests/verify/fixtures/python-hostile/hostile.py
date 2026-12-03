import socket
import time
import urllib.request


def spin() -> int:
    """Loop until the sandbox kills the process.

    post: result >= 0
    """
    while True:
        time.sleep(0.01)


def fetch_remote() -> str:
    """Return the body of an external URL.

    post: isinstance(result, str)
    """
    with urllib.request.urlopen("http://example.com", timeout=5) as response:
        return response.read().decode("utf-8", "replace")


def raw_socket() -> int:
    """Open a TCP connection to an external host.

    post: result >= 0
    """
    connection = socket.create_connection(("93.184.216.34", 80), timeout=3)
    connection.close()
    return 1


def local_work(value: int) -> int:
    """Double a number.

    post: result == value * 2
    """
    return value * 2 + 1
