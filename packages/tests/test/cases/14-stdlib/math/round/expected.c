#include "runtime.h"
#include <math.h>

int main(void) {
    TSC_INIT();
    tsc_out_f64((double)(round(3.6)));
    tsc_out_ch('\n');
    tsc_out_f64((double)(round(3.4)));
    tsc_out_ch('\n');
    return 0;
}
