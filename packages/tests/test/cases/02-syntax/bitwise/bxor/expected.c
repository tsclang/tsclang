#include "runtime.h"

int main(void) {
    TSC_INIT();
    tsc_out_f64((double)(0b1010 ^ 0b1100));
    tsc_out_ch('\n');
    return 0;
}
