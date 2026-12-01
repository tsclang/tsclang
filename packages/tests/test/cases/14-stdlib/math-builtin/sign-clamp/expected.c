#include "runtime.h"

static double tsc_clamp(double v, double lo, double hi) {
    return v < lo ? lo : (v > hi ? hi : v);
}

int main(void) {
    TSC_INIT();
    tsc_out_f64((double)((42 > 0.0) - (42 < 0.0) + 0.0));
    tsc_out_ch('\n');
    tsc_out_f64((double)((-42 > 0.0) - (-42 < 0.0) + 0.0));
    tsc_out_ch('\n');
    tsc_out_f64((double)((0 > 0.0) - (0 < 0.0) + 0.0));
    tsc_out_ch('\n');
    tsc_out_f64((double)(tsc_clamp(5, 0, 10)));
    tsc_out_ch('\n');
    tsc_out_f64((double)(tsc_clamp(-5, 0, 10)));
    tsc_out_ch('\n');
    tsc_out_f64((double)(tsc_clamp(15, 0, 10)));
    tsc_out_ch('\n');
    return 0;
}
