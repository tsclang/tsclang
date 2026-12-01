#include "runtime.h"

int main(void) {
    TSC_INIT();
    d64_t x = 150000000LL;
    tsc_out_string(tsc_d64_to_string(x));
    tsc_out_ch('\n');
    return 0;
}
