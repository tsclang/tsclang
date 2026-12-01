#include "runtime.h"

int main(void) {
    TSC_INIT();
    int64_t x = 9223372036854775807LL;
    tsc_out_i64(x);
    tsc_out_ch('\n');
    return 0;
}
