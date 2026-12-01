#include "runtime.h"

int main(void) {
    TSC_INIT();
    const int32_t x = 1000000;
    tsc_out_i32(x);
    tsc_out_ch('\n');
    return 0;
}
