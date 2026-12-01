#include "runtime.h"

int main(void) {
    TSC_INIT();
    d32_t a = 2147483647;
    a = (d32_t)((uint32_t)a + (uint32_t)(d32_t)(0.0001 * 10000.0));
    tsc_out_dec((int64_t)(a), 10000, 4);
    tsc_out_ch('\n');
    d8_t b = 127;
    b = (d8_t)((uint8_t)b - (uint8_t)(d8_t)(-0.01 * 100.0));
    tsc_out_dec((int64_t)(b), 100, 2);
    tsc_out_ch('\n');
    return 0;
}
