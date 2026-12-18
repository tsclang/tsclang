# 13.7 — bare install syncs the lock with the manifest: every declared
# dependency is registry-managed and gets a lock entry (#426: unknown
# packages must fail loudly, covered by err-sync-unknown-dep).
echo '{"name":"test","version":"1.0.0","dependencies":{"mylib":"1.0.0","pkgB":"2.0.0"}}' > tsc.package.json
tsclang install
test -f tsc.package.lock && echo "lock-created"
grep -q '"mylib"' tsc.package.lock && grep -q '"pkgB"' tsc.package.lock && echo "deps-synced"
