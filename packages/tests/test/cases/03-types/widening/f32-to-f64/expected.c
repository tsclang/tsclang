#include "runtime.h"

int main(void) {
    TSC_INIT();
    const float a = 1.5f;
    const double b = a;
    tsc_out_f64((double)(b));
    tsc_out_ch('\n');
    return 0;
}
