#include "runtime.h"

int main(void) {
    TSC_INIT();
    tsc_out_f64((double)((2 + 3) * 4));
    tsc_out_ch('\n');
    return 0;
}
