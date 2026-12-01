#include "runtime.h"
#include <math.h>

int main(void) {
    TSC_INIT();
    tsc_out_f64((double)(log10(1000.0)));
    tsc_out_ch('\n');
    return 0;
}
