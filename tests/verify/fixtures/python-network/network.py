import socket
import urllib.request


def fetch_remote() -> str:
    """Return the body of an external URL.

    post: isinstance(result, str)
    """
    with urllib.request.urlopen("http://example.com", timeout=5) as response:
        return response.read().decode("utf-8", "replace")


def socket_connect() -> int:
    """Open a TCP connection to an external address.

    post: result == 1
    """
    connection = socket.create_connection(("93.184.216.34", 80), timeout=3)
    connection.close()
    return 1


def local_double(value: int) -> int:
    """Double a number.

    post: result == value * 2
    """
    return value * 2
