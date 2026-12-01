#include "runtime.h"

int main(void) {
    TSC_INIT();
    d64_t a = 150000000LL;
    tsc_out_dec((int64_t)(a), 100000000, 8);
    tsc_out_ch('\n');
    return 0;
}
