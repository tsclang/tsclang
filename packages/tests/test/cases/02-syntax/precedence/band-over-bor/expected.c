#include "runtime.h"

int main(void) {
    TSC_INIT();
    tsc_out_f64((double)(1 | 2 & 3));
    tsc_out_ch('\n');
    return 0;
}
