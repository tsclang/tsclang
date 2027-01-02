#include "runtime.h"

void _tsc_main(void) {
    double x = 0;
    tsc_out_f64((double)(x));
    tsc_out_ch('\n');
    x = 5;
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
