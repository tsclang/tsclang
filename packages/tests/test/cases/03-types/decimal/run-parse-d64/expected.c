#include "runtime.h"

int main(void) {
    TSC_INIT();
    d64_t x = tsc_d64_parse(STR_LIT("1.5"));
    tsc_out_dec((int64_t)(x), 100000000, 8);
    tsc_out_ch('\n');
    return 0;
}
