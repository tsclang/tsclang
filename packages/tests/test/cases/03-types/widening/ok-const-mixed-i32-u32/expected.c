#include "runtime.h"

int main(void) {
    TSC_INIT();
    const int32_t a = 1;
    const uint32_t b = 2U;
    const double x = (double)(a + (int32_t)b);
    tsc_out_f64((double)(x));
    tsc_out_ch('\n');
    return 0;
}
