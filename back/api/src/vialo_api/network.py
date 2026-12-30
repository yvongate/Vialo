"""Le serveur ne répond qu'à sa machine et au réseau local : les scènes ne sont pas floutées
(AD-12, INV-1)."""

from ipaddress import ip_address

from fastapi.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send


def is_local(host: str) -> bool:
    """Une adresse de la machine ou du réseau local."""
    try:
        address = ip_address(host)
    except ValueError:  # pas une adresse : aucune connexion réseau n'en donne
        return True
    return address.is_private or address.is_loopback or address.is_link_local


class LocalNetworkOnly:
    def __init__(self, app: ASGIApp):
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        client = scope.get("client")
        if scope["type"] == "http" and client and not is_local(client[0]):
            answer = JSONResponse(
                {"code": "local_only", "message": "Ce serveur ne répond qu'au réseau local."},
                status_code=403,
            )
            return await answer(scope, receive, send)
        await self.app(scope, receive, send)
