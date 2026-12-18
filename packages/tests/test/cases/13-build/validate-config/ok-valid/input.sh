# 00.7.7 / #289 п.5 — a valid manifest passes with exit 0 (library with an
# optional `main` is allowed since #253).
tsclang validate-config manifest.json && echo "valid-ok"
