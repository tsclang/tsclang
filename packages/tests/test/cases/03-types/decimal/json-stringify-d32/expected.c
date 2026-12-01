#include "runtime.h"

int main(void) {
    TSC_INIT();
    d32_t x = 25000;
    tsc_out_string(tsc_d32_to_string(x));
    tsc_out_ch('\n');
    return 0;
}
