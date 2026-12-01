#include "runtime.h"
#include <math.h>

int main(void) {
    TSC_INIT();
    tsc_out_f64((double)(hypot(3.0, 4.0)));
    tsc_out_ch('\n');
    return 0;
}
