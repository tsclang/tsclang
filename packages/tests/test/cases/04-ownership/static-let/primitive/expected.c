#include "runtime.h"

static int32_t x = 42;

int main(void) {
    TSC_INIT();
    tsc_out_i32(x);
    tsc_out_ch('\n');
    return 0;
}
