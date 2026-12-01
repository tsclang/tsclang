#include "runtime.h"

int main(void) {
    TSC_INIT();
    const double a = 1.5;
    const float b = (float)a;
    tsc_out_f64((double)b);
    tsc_out_ch('\n');
    return 0;
}
