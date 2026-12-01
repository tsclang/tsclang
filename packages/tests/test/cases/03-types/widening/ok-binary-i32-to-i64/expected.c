#include "runtime.h"

int main(void) {
    TSC_INIT();
    int64_t x = 5LL + 3LL;
    tsc_out_i64(x);
    tsc_out_ch('\n');
    return 0;
}
