#include "runtime.h"

int main(void) {
    TSC_INIT();
    const uint32_t a = 3000000000U;
    const int64_t b = a;
    tsc_out_i64(b);
    tsc_out_ch('\n');
    return 0;
}
