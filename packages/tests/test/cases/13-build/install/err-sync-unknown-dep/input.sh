# 13.7 / #426 — a manifest dependency unknown to the registry (fresh entry,
# no lock record) fails the bare install loudly: exit 1 with a not-found
# error, not a silent skip with exit 0 and a half-installed lock.
echo '{"name":"test","version":"1.0.0","dependencies":{"mylib":"1.0.0","nosuchlib":"2.0.0"}}' > tsc.package.json
tsclang install 2>&1
