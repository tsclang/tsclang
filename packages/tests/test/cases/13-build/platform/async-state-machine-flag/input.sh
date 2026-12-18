# 00.6.4:9-11 / #289 п.11 — the --async CLI flag overrides the target
# profile's async model: the AVR profile defaults to async:"none", and
# `--async state_machine` flips it without touching the code. Transpile-only
# (--emit c), so no avr-gcc is needed.
tsclang build main.tsc --target avr --mcu atmega328p --async state_machine --emit c --out-dir dist
test -f dist/main.c && echo "c-exists"
grep -q "main_state" dist/main.c && echo "state-struct"
grep -q "main_poll" dist/main.c && echo "poll-fn"
