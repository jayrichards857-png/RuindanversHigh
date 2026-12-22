"""Names of places no camera may watch. The same list as src/lib/building.ts; a test compares the two."""

import re

PRIVATE = re.compile(
    r"\b(bath ?rooms?|rest ?rooms?|toilets?|wash ?rooms?|lavator(?:y|ies)|wc|stalls?|urinals?|chang(?:e|ing)[ -]?(?:rooms?|areas?)|locker[ -]?rooms?|showers?|dressing[ -]?rooms?|undress(?:ing)?|nurse'?s? exam)\b",
    re.I,
)


def sounds_private(name: str) -> bool:
    return bool(PRIVATE.search(re.sub(r"[_-]+", " ", name)))


REFUSED = "That name points at a private place. Cameras can't watch bathrooms, their entrances, locker rooms or changing areas."
