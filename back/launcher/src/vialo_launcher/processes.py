"""Les processus du lanceur : être le seul à traiter la file, et retrouver un calcul lancé avant
un redémarrage.

Un numéro de processus seul ne suffit pas : après un redémarrage du PC, un autre programme peut
le porter. On le compare donc avec sa date de démarrage.
"""

import os
import signal
import subprocess
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path


def _windows_start_mark(pid: int) -> str | None:
    import ctypes
    from ctypes import wintypes

    query_limited_information, still_active = 0x1000, 259
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.OpenProcess.restype = wintypes.HANDLE
    kernel.OpenProcess.argtypes = (wintypes.DWORD, wintypes.BOOL, wintypes.DWORD)
    kernel.GetExitCodeProcess.argtypes = (wintypes.HANDLE, ctypes.POINTER(wintypes.DWORD))
    kernel.GetProcessTimes.argtypes = (wintypes.HANDLE, *[ctypes.POINTER(wintypes.FILETIME)] * 4)
    kernel.CloseHandle.argtypes = (wintypes.HANDLE,)
    # Jamais `os.kill(pid, 0)` ici : sous Windows, il tue le processus.
    handle = kernel.OpenProcess(query_limited_information, False, pid)
    if not handle:
        return None
    try:
        code = wintypes.DWORD()
        if not kernel.GetExitCodeProcess(handle, ctypes.byref(code)) or code.value != still_active:
            return None
        times = [wintypes.FILETIME() for _ in range(4)]
        if not kernel.GetProcessTimes(handle, *map(ctypes.byref, times)):
            return None
        return str(times[0].dwHighDateTime << 32 | times[0].dwLowDateTime)
    finally:
        kernel.CloseHandle(handle)


def _linux_start_mark(pid: int) -> str | None:
    try:
        stat = Path(f"/proc/{pid}/stat").read_text()
        boot = Path("/proc/sys/kernel/random/boot_id").read_text().strip()
    except OSError:
        return None
    fields = stat.rsplit(")", 1)[1].split()  # à partir du 3e champ : état, ...
    return None if fields[0] == "Z" else f"{boot}-{fields[19]}"


def start_mark(pid: int) -> str | None:
    """Marque de démarrage d'un processus vivant, ou `None` s'il n'existe plus."""
    return _windows_start_mark(pid) if os.name == "nt" else _linux_start_mark(pid)


@contextmanager
def exclusive_lock(path: Path) -> Iterator[bool]:
    """Rend `True` au seul processus qui tient le verrou de ce fichier.

    Le système le reprend à la fin du processus, même tué : rien à nettoyer.
    """
    with path.open("a") as file:
        try:
            if os.name == "nt":
                import msvcrt

                file.seek(0)  # `msvcrt` verrouille à partir de la position courante
                msvcrt.locking(file.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl

                fcntl.flock(file, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            yield False
        else:
            yield True


def detached() -> dict:
    """Options de lancement : le calcul survit à l'arrêt du lanceur (Ctrl+C compris)."""
    if os.name == "nt":
        return {"creationflags": subprocess.CREATE_NEW_PROCESS_GROUP}
    return {"start_new_session": True}


def kill_tree(pid: int) -> None:
    """Arrête un processus lancé avec `detached()`, et ses enfants."""
    if os.name == "nt":
        subprocess.run(["taskkill", "/T", "/F", "/PID", str(pid)], capture_output=True, check=False)
        return
    try:
        os.killpg(pid, signal.SIGKILL)
    except ProcessLookupError:
        pass
