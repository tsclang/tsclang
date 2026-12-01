#include "runtime.h"
#include <math.h>

int main(void) {
    TSC_INIT();
    const double v = log(2.718281828);
    tsc_out_f64((double)(v));
    tsc_out_ch('\n');
    return 0;
}
