#!/bin/sh
# Arm freestanding build contract (#326): the arm profile sets console_uart +
# os:false, so the compile must carry -DTSC_CONSOLE_UART/-DTSC_CONSOLE_BAUD
# (the semihosting console writer in runtime.h) and link -lm WITHOUT
# -lpthread — arm-none-eabi has no pthreads; the flag is a hard link error
# there. Codegen must emit tsc_out_* calls, not printf. arm-none-eabi-gcc is
# a shim that records argv and fakes the artifact, so the case is
# deterministic on every host. needs-unix: on win32 the runner re-executes
# the script inside WSL (a native spawn cannot exec script shims).

mkdir -p shims
printf '%s\n' '#!/bin/sh' \
  'printf "%s\n" "$@" > arm-argv.txt' \
  'prev=' \
  'for a in "$@"; do' \
  '  [ "$prev" = "-o" ] && : > "$a"' \
  '  prev="$a"' \
  'done' > shims/arm-none-eabi-gcc
chmod +x shims/arm-none-eabi-gcc
PATH="$PWD/shims:$PATH"
export PATH

tsclang build --build arm --out-dir out

test -f out/main && echo "binary-ok"
grep -q 'tsc_out_str' out/main.c && echo "codegen-ok"
grep -qx -- '-DTSC_CONSOLE_UART' arm-argv.txt && echo "uart-define-ok"
grep -qx -- '-DTSC_CONSOLE_BAUD=115200' arm-argv.txt && echo "baud-define-ok"
grep -qx -- '-std=c11' arm-argv.txt && echo "std-ok"
grep -qx -- '-lm' arm-argv.txt && echo "lm-ok"
if grep -qx -- '-lpthread' arm-argv.txt; then echo "unexpected -lpthread"; exit 1; fi
echo "no-pthread-ok"
