#include "runtime.h"

static int32_t x;

int main(void) {
    TSC_INIT();
    x = 1;
    x = 2;
    tsc_out_i32(x);
    tsc_out_ch('\n');
    return 0;
}
