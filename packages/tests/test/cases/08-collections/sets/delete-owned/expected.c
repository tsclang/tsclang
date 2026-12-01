#include "runtime.h"

int main(void) {
    TSC_INIT();
    TscSet_i32 s = tsc_set_create_i32();
    tsc_set_add_i32(&s, 42);
    tsc_set_add_i32(&s, 10);
    bool removed = tsc_set_delete_i32(&s, 42);
    if (removed) {
        tsc_out_str("deleted\n");
    }
    tsc_out_u64((uint64_t)s.size);
    tsc_out_ch('\n');
    return 0;
}
