#include "runtime.h"

int main(void) {
    TSC_INIT();
    int64_t a = 9007199254770993LL + 1LL;
    tsc_out_i64(a);
    tsc_out_ch('\n');
    return 0;
}
