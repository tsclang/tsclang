#include "runtime.h"

int main(void) {
    TSC_INIT();
    d8_t x = tsc_d8_parse(STR_LIT("0.5"));
    tsc_out_dec((int64_t)(x), 100, 2);
    tsc_out_ch('\n');
    return 0;
}
