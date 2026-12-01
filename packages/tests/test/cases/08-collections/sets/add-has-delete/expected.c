#include "runtime.h"

int main(void) {
    TSC_INIT();
    TscSet_i32 s = tsc_set_create_i32();
    tsc_set_add_i32(&s, 1);
    tsc_set_add_i32(&s, 2);
    tsc_set_add_i32(&s, 1);
    tsc_out_u64((uint64_t)s.size);
    tsc_out_ch('\n');
    tsc_out_bool(tsc_set_has_i32(&s, 1));
    tsc_out_ch('\n');
    tsc_out_bool(tsc_set_has_i32(&s, 3));
    tsc_out_ch('\n');
    bool removed = tsc_set_delete_i32(&s, 1);
    tsc_out_bool(removed);
    tsc_out_ch('\n');
    tsc_out_u64((uint64_t)s.size);
    tsc_out_ch('\n');
    return 0;
}
