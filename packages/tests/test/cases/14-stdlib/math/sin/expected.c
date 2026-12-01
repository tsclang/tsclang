#include "runtime.h"
#include <math.h>

int main(void) {
    TSC_INIT();
    tsc_out_f64((double)(sin(0.0)));
    tsc_out_ch('\n');
    return 0;
}
