#include "runtime.h"

void lib_foo(void) {
    tsc_out_i32(1);
    tsc_out_ch('\n');
}

int main(void) {
    TSC_INIT();
    lib_foo();
    return 0;
}
