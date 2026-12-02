#include "runtime.h"

typedef double Status;

int main(void) {
    TSC_INIT();
    const Status s = 1;
    const Status t = 2;
    tsc_out_f64((double)(s));
    tsc_out_ch(' ');
    tsc_out_f64((double)(t));
    tsc_out_ch('\n');
    return 0;
}
