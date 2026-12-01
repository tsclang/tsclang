#include "runtime.h"

int main(void) {
    TSC_INIT();
    d16_t a = 50;
    tsc_out_dec((int64_t)(a), 100, 2);
    tsc_out_ch('\n');
    return 0;
}
