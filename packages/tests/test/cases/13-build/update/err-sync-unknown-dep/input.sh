# 13.7 / #426 — bare update hits the same contract as bare install: a
# manifest dependency unknown to the registry (fresh entry, no lock record)
# exits 1 instead of silently skipping it (П6 — no silent sibling bugs).
echo '{"name":"test","version":"1.0.0","dependencies":{"nosuchlib":"2.0.0"}}' > tsc.package.json
tsclang update 2>&1
