#include "runtime.h"

int main(void) {
    TSC_INIT();
    double au0024b = 1.0;
    tsc_out_f64((double)(au0024b));
    tsc_out_ch('\n');
    return 0;
}
