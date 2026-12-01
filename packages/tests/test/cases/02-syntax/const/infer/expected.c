#include "runtime.h"

int main(void) {
    TSC_INIT();
    const double x = 100.0;
    tsc_out_f64((double)(x));
    tsc_out_ch('\n');
    return 0;
}
