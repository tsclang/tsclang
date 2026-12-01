#include "runtime.h"

d32_t half(void) {
    return 15000;
}

int main(void) {
    TSC_INIT();
    d32_t x = half();
    tsc_out_dec((int64_t)(x), 10000, 4);
    tsc_out_ch('\n');
    return 0;
}
