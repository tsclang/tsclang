#include "runtime.h"

int main(void) {
    TSC_INIT();
    const uint32_t a = 4000000000U;
    const uint64_t b = a;
    tsc_out_u64(b);
    tsc_out_ch('\n');
    return 0;
}
