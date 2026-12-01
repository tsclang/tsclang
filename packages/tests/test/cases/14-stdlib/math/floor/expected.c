#include "runtime.h"
#include <math.h>

int main(void) {
    TSC_INIT();
    tsc_out_f64((double)(floor(3.7)));
    tsc_out_ch('\n');
    return 0;
}
