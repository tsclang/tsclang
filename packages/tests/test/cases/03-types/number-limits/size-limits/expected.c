#include "runtime.h"
#include <stddef.h>

int main(void) {
    TSC_INIT();
    const size_t a = SIZE_MAX;
    const size_t b = SIZE_MAX;
    const ptrdiff_t c = PTRDIFF_MIN;
    tsc_out_u64((uint64_t)a);
    tsc_out_ch('\n');
    tsc_out_u64((uint64_t)b);
    tsc_out_ch('\n');
    tsc_out_i64((int64_t)c);
    tsc_out_ch('\n');
    return 0;
}
