#include "runtime.h"
#include <math.h>

int main(void) {
    TSC_INIT();
    const float x = (float)(1.5);
    tsc_out_f64((double)x);
    tsc_out_ch('\n');
    return 0;
}
