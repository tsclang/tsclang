#include "runtime.h"

int main(void) {
    TSC_INIT();
    const d8_t a = 127;
    const d8_t b = (d8_t)((uint8_t)a + (uint8_t)(d8_t)(0.01 * 100.0));
    tsc_out_dec((int64_t)(b), 100, 2);
    tsc_out_ch('\n');
    const d16_t c = 32767;
    const d16_t d = (d16_t)((uint16_t)c + (uint16_t)(d16_t)(0.01 * 100.0));
    tsc_out_dec((int64_t)(d), 100, 2);
    tsc_out_ch('\n');
    const d32_t e = 2147483647;
    const d32_t f = (d32_t)((uint32_t)e + (uint32_t)(d32_t)(0.0001 * 10000.0));
    tsc_out_dec((int64_t)(f), 10000, 4);
    tsc_out_ch('\n');
    const d64_t g = 9223372036854775807LL;
    const d64_t h = (d64_t)((uint64_t)g + (uint64_t)(d64_t)(0.00000001 * 100000000.0));
    tsc_out_dec((int64_t)(h), 100000000, 8);
    tsc_out_ch('\n');
    return 0;
}
