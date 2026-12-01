#include "runtime.h"
#include <math.h>

int main(void) {
    TSC_INIT();
    tsc_out_f64((double)(pow(2.0, pow(3.0, 2.0))));
    tsc_out_ch('\n');
    return 0;
}
