#include "runtime.h"

int main(void) {
    TSC_INIT();
    d16_t x = tsc_d16_parse(STR_LIT("12.34"));
    tsc_out_dec((int64_t)(x), 100, 2);
    tsc_out_ch('\n');
    return 0;
}
