#include "runtime.h"

int main(void) {
    TSC_INIT();
    const d8_t a = 127;
    const d8_t b = (-127);
    const d16_t c = 32767;
    const d64_t d = 9223372036854775807LL;
    const d8_t e = 127;
    tsc_out_dec((int64_t)(a), 100, 2);
    tsc_out_ch(' ');
    tsc_out_dec((int64_t)(b), 100, 2);
    tsc_out_ch('\n');
    tsc_out_dec((int64_t)(c), 100, 2);
    tsc_out_ch('\n');
    tsc_out_dec((int64_t)(d), 100000000, 8);
    tsc_out_ch('\n');
    tsc_out_dec((int64_t)(e), 100, 2);
    tsc_out_ch('\n');
    return 0;
}
