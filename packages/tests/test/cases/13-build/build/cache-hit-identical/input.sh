# 00.7.2:23,45 / #289 п.1 — compilation cache semantics: a rebuild without
# changes reuses the cached module (prints `cache-hit-identical`), `--no-cache`
# forces a full recompile. The cache is per-module (libraryMode deps), so the
# case builds a main + import pair; TSCLANG_CACHE_DIR isolates it from the
# developer's global ~/.tsclang/cache.
export TSCLANG_CACHE_DIR="$PWD/cache-tmp"

tsclang build main.tsc --emit c --out-dir dist 2>&1 | grep -c "cache-hit-identical" | sed 's/^/first:/'
tsclang build main.tsc --emit c --out-dir dist 2>&1 | grep "cache-hit-identical" | sed 's/^/second:/'
tsclang build main.tsc --emit c --no-cache --out-dir dist 2>&1 | grep -c "cache-hit-identical" | sed 's/^/nocache:/'
test -f dist/main.c && echo "c-exists"
