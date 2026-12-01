#include "runtime.h"

double mix_i32_f64(int32_t a, double b) {
    return b * a;
}

int main(void) {
    TSC_INIT();
    tsc_out_f64((double)(mix_i32_f64(2, 3.5)));
    tsc_out_ch('\n');
    return 0;
}
