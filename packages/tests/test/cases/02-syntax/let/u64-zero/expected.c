#include "runtime.h"

int main(void) {
    TSC_INIT();
    uint64_t x = 0U;
    tsc_out_u64(x);
    tsc_out_ch('\n');
    return 0;
}
