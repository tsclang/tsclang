#include "runtime.h"

int main(void) {
    TSC_INIT();
    tsc_out_f64((double)(1.23456789012345678e+89));
    tsc_out_ch('\n');
    return 0;
}
