# 13.7 — #419: bare install syncs the lock with the FULL manifest (npm
# model): --production affects installation only, the lock always records
# dependencies + devDependencies — bare update after it must not flip-flop.
echo '{"name":"app","version":"0.1.0","type":"package","dependencies":{"lib":"1.0.0"},"devDependencies":{"mylib":"1.0.0"}}' > tsc.package.json
tsclang install --production
grep -q '"lib"' tsc.package.lock && echo "prod-synced"
grep -q '"mylib"' tsc.package.lock && echo "dev-in-lock"
tsclang update
grep -q '"mylib"' tsc.package.lock && echo "dev-still-in-lock"
