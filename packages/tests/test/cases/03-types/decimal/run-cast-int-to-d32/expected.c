#include "runtime.h"

int main(void) {
    TSC_INIT();
    int32_t i = 5;
    d32_t d = (d32_t)(i * 10000);
    tsc_out_dec((int64_t)(d), 10000, 4);
    tsc_out_ch('\n');
    return 0;
}
