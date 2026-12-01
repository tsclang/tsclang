#include "runtime.h"
#include <math.h>

int main(void) {
    TSC_INIT();
    tsc_out_bool(M_SQRT1_2 > 0.7);
    tsc_out_ch('\n');
    tsc_out_bool(M_SQRT1_2 < 0.8);
    tsc_out_ch('\n');
    return 0;
}
