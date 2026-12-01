#include "runtime.h"
#include <math.h>

int main(void) {
    TSC_INIT();
    tsc_out_f64((double)(cos(0.0)));
    tsc_out_ch('\n');
    return 0;
}
