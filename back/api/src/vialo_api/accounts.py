"""Comptes, sessions, codes de secours et suppression (E06).

Seules des empreintes sont gardées : Argon2 pour le mot de passe et pour le code de secours, trop
court pour une empreinte rapide, SHA-256 pour le jeton de session, long et tiré au hasard. Argon2
est lent exprès : il se calcule hors des transactions, qui bloqueraient toute écriture dans la base.
"""

import re
import secrets
from datetime import timedelta

from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from .db import Sessions
from .models import Account, LoginSession, PasswordReset, now
from .states import StateError, free_reservations, token_hash

# Ni accent ni alphabet voisin : deux pseudos ne se ressemblent pas au point de se confondre.
PSEUDO = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{2,19}")
PASSWORD_MIN = 8
PASSWORD_MAX = 128
CODE = re.compile(r"[0-9]{6}")
CODE_LIFETIME = timedelta(minutes=15)
CODE_TRIES = 5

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


def _check_password(password: str) -> None:
    if not PASSWORD_MIN <= len(password) <= PASSWORD_MAX:
        raise StateError(
            "invalid_password",
            f"Le mot de passe prend {PASSWORD_MIN} à {PASSWORD_MAX} caractères.",
        )


def _account(session: Session, pseudo: str) -> Account | None:
    """Le compte de ce pseudo, sans égard à la casse ni aux espaces autour."""
    pseudo = pseudo.strip()
    if not PSEUDO.fullmatch(pseudo):
        return None
    return session.scalars(select(Account).where(Account.pseudo == pseudo)).first()


def create_account(sessions: Sessions, pseudo: str, password: str) -> None:
    pseudo = pseudo.strip()
    if not PSEUDO.fullmatch(pseudo):
        raise StateError(
            "invalid_pseudo",
            "Le pseudo prend 3 à 20 lettres sans accent, chiffres, points ou tirets.",
        )
    _check_password(password)
    password_hash = HASHER.hash(_bytes(password))
    with sessions.begin() as session:
        if session.scalars(select(Account.id).where(Account.pseudo == pseudo)).first():
            raise StateError("pseudo_taken", "Ce pseudo est déjà pris.")
        session.add(Account(pseudo=pseudo, password_hash=password_hash))


def _refused_credentials() -> StateError:
    return StateError("bad_credentials", "Le pseudo ou le mot de passe est faux.")


def open_session(sessions: Sessions, pseudo: str, password: str) -> tuple[str, str]:
    """(jeton, pseudo tel qu'il a été créé). Le même refus, que le pseudo ou le mot de passe
    soit faux."""
    with sessions.begin() as session:
        account = _account(session, pseudo)
    matches = _matches(account.password_hash if account else _NOBODY, password)
    if account is None or not matches:
        raise _refused_credentials()
    token = secrets.token_urlsafe(32)
    with sessions.begin() as session:
        # Un code de secours a pu changer le mot de passe pendant la vérification : l'ancien
        # n'ouvre alors plus de session.
        current = session.scalar(select(Account.password_hash).where(Account.id == account.id))
        if current != account.password_hash:
            raise _refused_credentials()
        session.add(LoginSession(token_hash=token_hash(token), account_id=account.id))
    return token, account.pseudo


def create_reset_code(sessions: Sessions, pseudo: str) -> tuple[str, str]:
    """(code à six chiffres, pseudo). Le code précédent du compte ne vaut plus."""
    code = f"{secrets.randbelow(10**6):06d}"
    code_hash = HASHER.hash(code)
    with sessions.begin() as session:
        account = _account(session, pseudo)
        if account is None:
            raise StateError("unknown_account", "Aucun compte n'a ce pseudo.")
        session.execute(delete(PasswordReset).where(PasswordReset.account_id == account.id))
        session.add(
            PasswordReset(
                account_id=account.id, code_hash=code_hash, expires_at=now() + CODE_LIFETIME
            )
        )
    return code, account.pseudo


def reset_password(sessions: Sessions, pseudo: str, code: str, password: str) -> tuple[str, str]:
    """Change le mot de passe avec un code de secours, ferme les sessions du compte et en ouvre
    une : (jeton, pseudo)."""
    # D'abord : un mot de passe refusé ne coûte pas un essai, et ne dit rien du compte.
    _check_password(password)
    refused = StateError("bad_reset_code", "Le pseudo ou le code est faux.")

    # L'essai est compté avant d'être vérifié : des envois simultanés ne dépassent pas la limite.
    with sessions.begin() as session:
        account = _account(session, pseudo)
        reset = None if account is None else session.get(PasswordReset, account.id)
        if reset is not None and reset.failed_attempts >= CODE_TRIES:
            reset = None
        expired = reset is not None and now() >= reset.expires_at
        if reset is not None and not expired:
            reset.failed_attempts += 1

    # Sans code en cours, la vérification prend le même temps.
    correct = CODE.fullmatch(code) is not None and _matches(
        reset.code_hash if reset else _NOBODY, code
    )
    if reset is None:
        raise refused
    same_code = (
        PasswordReset.account_id == reset.account_id,
        PasswordReset.code_hash == reset.code_hash,
    )
    if not correct:
        if reset.failed_attempts >= CODE_TRIES:
            with sessions.begin() as session:
                session.execute(delete(PasswordReset).where(*same_code))
        raise refused
    if expired:
        raise StateError("reset_code_expired", "Ce code a expiré. Demandez-en un nouveau.")

    password_hash = HASHER.hash(_bytes(password))
    token = secrets.token_urlsafe(32)
    with sessions.begin() as session:
        # Une seule fois : un autre envoi a pu s'en servir, ou un nouveau code le remplacer.
        if session.execute(delete(PasswordReset).where(*same_code)).rowcount != 1:
            raise refused
        account = session.get_one(Account, reset.account_id)
        account.password_hash = password_hash
        session.execute(delete(LoginSession).where(LoginSession.account_id == account.id))
        session.add(LoginSession(token_hash=token_hash(token), account_id=account.id))
    return token, account.pseudo


def delete_account(sessions: Sessions, account_id: str, password: str) -> None:
    """Supprime le compte, ses sessions et son code de secours, contre son mot de passe.

    Ses réservations redeviennent libres ; ses rues en calcul ou faites restent, sans pseudo.
    Aucun fichier n'est touché : ni vidéo reçue, ni scène.
    """
    gone = StateError("session_required", "Connectez-vous pour continuer.")
    refused = StateError("bad_password", "Le mot de passe est faux.")
    with sessions.begin() as session:
        account = session.get(Account, account_id)
    if account is None:
        raise gone
    if not _matches(account.password_hash, password):
        raise refused
    with sessions.begin() as session:
        # Pendant la vérification, le compte a pu être supprimé, ou son mot de passe changer.
        current = session.scalar(select(Account.password_hash).where(Account.id == account_id))
        if current is None:
            raise gone
        if current != account.password_hash:
            raise refused
        free_reservations(session, account_id)
        # La base fait le reste : sessions et code effacés, `mission.account_id` vidé.
        session.execute(delete(Account).where(Account.id == account_id))


def account_of(sessions: Sessions, token: str) -> str | None:
    """L'identifiant du compte dont ce jeton ouvre la session."""
    with sessions.begin() as session:
        opened = session.get(LoginSession, token_hash(token))
        return None if opened is None else opened.account_id


def close_session(sessions: Sessions, token: str) -> None:
    with sessions.begin() as session:
        session.execute(delete(LoginSession).where(LoginSession.token_hash == token_hash(token)))
