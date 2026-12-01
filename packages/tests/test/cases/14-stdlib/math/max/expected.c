#include "runtime.h"
#include <math.h>

int main(void) {
    TSC_INIT();
    tsc_out_f64((double)(fmax(3.0, 7.0)));
    tsc_out_ch('\n');
    tsc_out_f64((double)(fmax(-1.0, -5.0)));
    tsc_out_ch('\n');
    return 0;
}
