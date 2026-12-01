#include "runtime.h"

int main(void) {
    TSC_INIT();
    d32_t a = 15000;
    d32_t b = 5000;
    d32_t c = (d32_t)((uint32_t)a + (uint32_t)b);
    tsc_out_dec((int64_t)(c), 10000, 4);
    tsc_out_ch('\n');
    return 0;
}
