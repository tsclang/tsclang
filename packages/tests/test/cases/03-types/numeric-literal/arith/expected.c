#include "runtime.h"

typedef double Status;

int main(void) {
    TSC_INIT();
    const Status s = 2;
    const double n = s + 1;
    tsc_out_f64((double)(n));
    tsc_out_ch('\n');
    return 0;
}
