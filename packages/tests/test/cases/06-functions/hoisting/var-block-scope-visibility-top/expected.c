#include "runtime.h"

static int32_t x;

int main(void) {
    TSC_INIT();
    if (true) {
        x = 1;
    }
    tsc_out_i32(x);
    tsc_out_ch('\n');
    return 0;
}
