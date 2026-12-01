#include "runtime.h"

int main(void) {
    TSC_INIT();
    d32_t a = -35000;
    d32_t b = (d32_t)abs(a);
    tsc_out_dec((int64_t)(b), 10000, 4);
    tsc_out_ch('\n');
    return 0;
}
