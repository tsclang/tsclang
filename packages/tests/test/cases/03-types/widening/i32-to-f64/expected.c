#include "runtime.h"

int main(void) {
    TSC_INIT();
    const int32_t a = 7;
    const double b = a;
    tsc_out_f64((double)(b));
    tsc_out_ch('\n');
    return 0;
}
