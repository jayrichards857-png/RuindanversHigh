"""
Text about a camera, fit for RealPass. RealPass refuses a whole list when one
value in it looks like an address or a password. A camera with an odd model name
must not block the others, so such parts are taken out here first.
"""

import re

_NOT = re.compile(r"[\x00-\x1f\x7f]+|://|@|\\|\b\d{1,3}(?:\.\d{1,3}){3}\b|pass(?:word|wd)?\s*[=:]\s*\S*", re.I)


def plain(s: object, most: int = 60) -> str:
    out = str(s)
    while (cut := _NOT.sub(" ", out)) != out:
        out = cut
    return re.sub(r"\s+", " ", out).strip()[:most].strip()


def word(s: object, more: str = "") -> str:
    """Only simple letters, numbers and a few signs."""
    return plain(re.sub(rf"[^A-Za-z0-9 _.{more}-]", " ", plain(s, 300)))


def words(v: object) -> list[str]:
    return [w for x in v if (w := word(x))][:20] if isinstance(v, list) else []


def check_name(s: object, what: str) -> str:
    """A name somebody types in. It is refused, not changed behind their back."""
    name = re.sub(r"\s+", " ", str(s or "")).strip()[:60]
    if not name:
        raise ValueError(f"Give {what} a name.")
    if plain(name) != name:
        raise ValueError("Leave addresses and passwords out of the name. People in RealPass can read it.")
    return name
