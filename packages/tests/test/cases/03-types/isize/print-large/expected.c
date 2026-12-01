#include "runtime.h"

int main(void) {
    TSC_INIT();
    const ptrdiff_t a = 4294967295;
    const ptrdiff_t b = -4294967296;
    tsc_out_i64((int64_t)a);
    tsc_out_ch('\n');
    tsc_out_i64((int64_t)b);
    tsc_out_ch('\n');
    return 0;
}
