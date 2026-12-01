#include "runtime.h"

static const double a_MAX = 100.0;

static const double b_MAX = 200.0;

int main(void) {
    TSC_INIT();
    tsc_out_f64((double)(a_MAX));
    tsc_out_ch('\n');
    tsc_out_f64((double)(b_MAX));
    tsc_out_ch('\n');
    return 0;
}
