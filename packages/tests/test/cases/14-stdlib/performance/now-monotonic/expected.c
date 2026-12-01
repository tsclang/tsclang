#include "runtime.h"

int main(void) {
    TSC_INIT();
    const double t1 = tsc_performance_now();
    const double t2 = tsc_performance_now();
    tsc_out_bool(t2 >= t1);
    tsc_out_ch('\n');
    return 0;
}
