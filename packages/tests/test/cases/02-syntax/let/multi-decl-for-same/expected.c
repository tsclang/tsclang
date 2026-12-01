#include "runtime.h"

int main(void) {
    TSC_INIT();
    for (double x = 0, y = 10; x < y; x++) {
        tsc_out_f64((double)(x));
        tsc_out_ch('\n');
    }
    return 0;
}
