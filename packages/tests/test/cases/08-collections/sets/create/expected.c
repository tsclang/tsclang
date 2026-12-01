#include "runtime.h"

int main(void) {
    TSC_INIT();
    TscSet_i32 s = tsc_set_create_i32();
    tsc_out_u64((uint64_t)s.size);
    tsc_out_ch('\n');
    return 0;
}
