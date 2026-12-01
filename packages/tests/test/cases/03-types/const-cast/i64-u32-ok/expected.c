#include "runtime.h"

int main(void) {
    TSC_INIT();
    const int64_t a = 1LL;
    const uint32_t b = 2U;
    const double c = (double)(a + (int64_t)b);
    tsc_out_f64((double)(c));
    tsc_out_ch('\n');
    return 0;
}
