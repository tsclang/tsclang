#include "runtime.h"

int main(void) {
    TSC_INIT();
    tsc_out_str("count: ");
    tsc_out_f64(3.0);
    tsc_out_ch('\n');
    return 0;
}
