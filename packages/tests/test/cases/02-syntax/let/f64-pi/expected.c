#include "runtime.h"

int main(void) {
    TSC_INIT();
    double x = 3.141592653589793;
    tsc_out_f64((double)(x));
    tsc_out_ch('\n');
    return 0;
}
