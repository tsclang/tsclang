#include "runtime.h"

int main(void) {
    TSC_INIT();
    d32_t x = tsc_d32_parse(STR_LIT("3.14"));
    d32_t y = tsc_d32_parse(STR_LIT("-0.5"));
    tsc_out_dec((int64_t)(x), 10000, 4);
    tsc_out_ch('\n');
    tsc_out_dec((int64_t)(y), 10000, 4);
    tsc_out_ch('\n');
    return 0;
}
