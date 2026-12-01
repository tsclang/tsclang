#include "runtime.h"
#include <math.h>

int main(void) {
    TSC_INIT();
    tsc_out_f64((double)(M_PI));
    tsc_out_ch('\n');
    tsc_out_f64((double)(M_E));
    tsc_out_ch('\n');
    return 0;
}
