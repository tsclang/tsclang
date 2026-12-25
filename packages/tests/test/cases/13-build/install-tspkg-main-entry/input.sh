# 00.4.7 / #428 p.2 — the dependency entry (main) comes from the
# DEPENDENCY manifest, not the local file: no index.tsc convention file,
# the package only ships src/entry.tsc named by tsc.package.json main.
tsclang install entrylib-1.0.0.tspkg

tsclang build main.tsc --emit c --no-cache && echo "build-ok"

# the entry file was really compiled in (the function body, not an extern)
grep -q "return 42" main.c && echo "entry-ok"