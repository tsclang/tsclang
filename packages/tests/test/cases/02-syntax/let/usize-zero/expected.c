#include "runtime.h"

int main(void) {
    TSC_INIT();
    size_t x = 0U;
    tsc_out_u64((uint64_t)x);
    tsc_out_ch('\n');
    return 0;
}
