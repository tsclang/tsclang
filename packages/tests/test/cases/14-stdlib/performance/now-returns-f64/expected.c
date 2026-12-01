#include "runtime.h"

int main(void) {
    TSC_INIT();
    const double t = tsc_performance_now();
    tsc_out_bool(t >= 0.0);
    tsc_out_ch('\n');
    return 0;
}
