#include "runtime.h"

int main(void) {
    TSC_INIT();
    int32_t a = 42;
    double b = 3.14;
    double c = a + b;
    tsc_out_f64((double)(c));
    tsc_out_ch('\n');
    return 0;
}
