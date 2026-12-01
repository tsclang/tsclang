#include "runtime.h"

int main(void) {
    TSC_INIT();
    const size_t n = 42U;
    tsc_out_u64((uint64_t)n);
    tsc_out_ch('\n');
    return 0;
}
