"""Un compte connecté, pour les essais qui réservent par l'API."""


def session_headers(client) -> dict:
    """Crée le compte d'essai s'il manque, ouvre une session et rend son en-tête."""
    credentials = {"pseudo": "essai", "password": "mot-de-passe-d-essai"}
    client.post("/api/accounts", json=credentials)
    token = client.post("/api/sessions", json=credentials).json()["token"]
    return {"Authorization": f"Bearer {token}"}
