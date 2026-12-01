#include "runtime.h"

int main(void) {
    TSC_INIT();
    const int32_t a = 100;
    const int64_t b = a;
    tsc_out_i64(b);
    tsc_out_ch('\n');
    return 0;
}
