#include "runtime.h"
#include <math.h>

int main(void) {
    TSC_INIT();
    tsc_out_bool(M_PI > 3.14);
    tsc_out_ch('\n');
    tsc_out_bool(M_E > 2.71);
    tsc_out_ch('\n');
    tsc_out_bool(M_SQRT2 > 1.41);
    tsc_out_ch('\n');
    tsc_out_bool(M_SQRT1_2 > 0.70);
    tsc_out_ch('\n');
    tsc_out_bool(M_LN2 > 0.69);
    tsc_out_ch('\n');
    tsc_out_bool(M_LN10 > 2.30);
    tsc_out_ch('\n');
    tsc_out_bool(M_LOG2E > 1.44);
    tsc_out_ch('\n');
    tsc_out_bool(M_LOG10E > 0.43);
    tsc_out_ch('\n');
    return 0;
}
