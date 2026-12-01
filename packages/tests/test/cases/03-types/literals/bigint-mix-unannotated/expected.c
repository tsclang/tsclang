#include "runtime.h"

int main(void) {
    TSC_INIT();
    int64_t a = 42LL + 1LL;
    tsc_out_i64(a);
    tsc_out_ch('\n');
    return 0;
}
