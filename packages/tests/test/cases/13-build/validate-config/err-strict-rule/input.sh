# 00.7.7:19 / #289 п.5 — unknown strict rule is rejected; the message lists
# the valid rules (prefix asserted — the full list lives in STRICT_RULES).
tsclang validate-config manifest.json 2>&1
