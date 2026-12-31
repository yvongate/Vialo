"""Le serveur ne répond qu'à sa machine et au réseau local : les scènes ne sont pas floutées
(AD-12, INV-1)."""

import socket
from functools import cache
from ipaddress import ip_address

from fastapi.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send

# Des fins de nom qu'aucun DNS public ne sert.
LOCAL_SUFFIXES = (".localhost", ".local", ".lan", ".home", ".home.arpa", ".internal")


def is_local(host: str) -> bool:
    """Une adresse de la machine ou du réseau local."""
    try:
        address = ip_address(host)
    except ValueError:  # pas une adresse : aucune connexion réseau n'en donne
        return True
    return address.is_private or address.is_loopback or address.is_link_local


@cache
def _machine_names() -> frozenset[str]:
    return frozenset(name.lower().rstrip(".") for name in (socket.gethostname(), socket.getfqdn()))


def is_local_name(header: str) -> bool:
    """L'en-tête `Host` désigne-t-il ce serveur par une adresse ou un nom du réseau local ?

    Sans cela, un site d'Internet ouvert dans un navigateur du réseau pourrait faire pointer son
    propre nom vers ce serveur et lire les scènes (« DNS rebinding »).
    """
    if header.startswith("["):  # [adresse IPv6]:port
        name = header[1:].partition("]")[0]
    else:
        name = header.partition(":")[0]
    name = name.lower().rstrip(".")
    try:
        ip_address(name)
    except ValueError:
        # Un nom sans point ne se réserve pas sur Internet.
        return bool(name) and (
            "." not in name or name.endswith(LOCAL_SUFFIXES) or name in _machine_names()
        )
    return is_local(name)


class LocalNetworkOnly:
    def __init__(self, app: ASGIApp):
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http" and not self._allowed(scope):
            answer = JSONResponse(
                {"code": "local_only", "message": "Ce serveur ne répond qu'au réseau local."},
                status_code=403,
            )
            return await answer(scope, receive, send)
        await self.app(scope, receive, send)

    @staticmethod
    def _allowed(scope: Scope) -> bool:
        client = scope.get("client")
        if client and not is_local(client[0]):
            return False
        # Un navigateur envoie toujours `Host`.
        host = dict(scope["headers"]).get(b"host")
        return host is None or is_local_name(host.decode("latin-1"))
