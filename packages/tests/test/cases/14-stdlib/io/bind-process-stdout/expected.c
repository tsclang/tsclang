#include "runtime.h"
#include "std/io.h"

int main(void) {
    TSC_INIT();
    tsc_console_bind(tsc_stdout_ptr());
    tsc_out_str("bound-ok\n");
    return 0;
}
