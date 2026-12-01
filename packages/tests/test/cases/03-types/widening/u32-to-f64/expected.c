#include "runtime.h"

int main(void) {
    TSC_INIT();
    const uint32_t a = 42U;
    const double b = a;
    tsc_out_f64((double)(b));
    tsc_out_ch('\n');
    return 0;
}
