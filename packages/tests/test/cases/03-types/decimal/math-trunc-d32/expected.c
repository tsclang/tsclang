#include "runtime.h"
#include <math.h>

int main(void) {
    TSC_INIT();
    d32_t a = 17000;
    d32_t b = (d32_t)trunc((double)(a) / 10000.0) * 10000.0;
    tsc_out_dec((int64_t)(b), 10000, 4);
    tsc_out_ch('\n');
    return 0;
}
