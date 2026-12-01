#include "runtime.h"

int main(void) {
    TSC_INIT();
    d32_t a = -15000;
    tsc_out_dec((int64_t)(a), 10000, 4);
    tsc_out_ch('\n');
    return 0;
}
