"""Comptes et sessions (E06).

Seules des empreintes sont gardées : Argon2 pour le mot de passe, SHA-256 pour le jeton de session,
long et tiré au hasard. Argon2 est lent exprès : il se calcule hors des transactions, qui
bloqueraient toute écriture dans la base.
"""

import re
import secrets

from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from sqlalchemy import delete, select

from .db import Sessions
from .models import Account, LoginSession
from .states import StateError, token_hash

# Ni accent ni alphabet voisin : deux pseudos ne se ressemblent pas au point de se confondre.
PSEUDO = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{2,19}")
PASSWORD_MIN = 8
PASSWORD_MAX = 128

# Argon2id avec les réglages recommandés par la bibliothèque (RFC 9106, mémoire réduite).
HASHER = PasswordHasher()
# Vérifiée pour un pseudo inconnu : la réponse prend le même temps et ne dit pas lequel est faux.
_NOBODY = HASHER.hash(secrets.token_urlsafe(32))


def _bytes(password: str) -> bytes:
    # Un caractère Unicode incomplet, permis par JSON, ne doit pas faire tomber le serveur.
    return password.encode("utf-8", "surrogatepass")


def _matches(password_hash: str, password: str) -> bool:
    if len(password) > PASSWORD_MAX:
        return False
    try:
        return HASHER.verify(password_hash, _bytes(password))
    except VerifyMismatchError:
        return False


def create_account(sessions: Sessions, pseudo: str, password: str) -> None:
    pseudo = pseudo.strip()
    if not PSEUDO.fullmatch(pseudo):
        raise StateError(
            "invalid_pseudo",
            "Le pseudo prend 3 à 20 lettres sans accent, chiffres, points ou tirets.",
        )
    if not PASSWORD_MIN <= len(password) <= PASSWORD_MAX:
        raise StateError(
            "invalid_password",
            f"Le mot de passe prend {PASSWORD_MIN} à {PASSWORD_MAX} caractères.",
        )
    password_hash = HASHER.hash(_bytes(password))
    with sessions.begin() as session:
        if session.scalars(select(Account.id).where(Account.pseudo == pseudo)).first():
            raise StateError("pseudo_taken", "Ce pseudo est déjà pris.")
        session.add(Account(pseudo=pseudo, password_hash=password_hash))


def open_session(sessions: Sessions, pseudo: str, password: str) -> tuple[str, str]:
    """(jeton, pseudo tel qu'il a été créé). Le même refus, que le pseudo ou le mot de passe
    soit faux."""
    pseudo = pseudo.strip()
    account = None
    if PSEUDO.fullmatch(pseudo):
        with sessions.begin() as session:
            account = session.scalars(select(Account).where(Account.pseudo == pseudo)).first()
    matches = _matches(account.password_hash if account else _NOBODY, password)
    if account is None or not matches:
        raise StateError("bad_credentials", "Le pseudo ou le mot de passe est faux.")
    token = secrets.token_urlsafe(32)
    with sessions.begin() as session:
        session.add(LoginSession(token_hash=token_hash(token), account_id=account.id))
    return token, account.pseudo


def account_of(sessions: Sessions, token: str) -> str | None:
    """L'identifiant du compte dont ce jeton ouvre la session."""
    with sessions.begin() as session:
        opened = session.get(LoginSession, token_hash(token))
        return None if opened is None else opened.account_id


def close_session(sessions: Sessions, token: str) -> None:
    with sessions.begin() as session:
        session.execute(delete(LoginSession).where(LoginSession.token_hash == token_hash(token)))
