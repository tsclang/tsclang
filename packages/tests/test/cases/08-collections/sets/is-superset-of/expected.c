#include "runtime.h"

int main(void) {
    TSC_INIT();
    TscSet_i32 a = tsc_set_create_i32();
    tsc_set_add_i32(&a, 1);
    tsc_set_add_i32(&a, 2);
    tsc_set_add_i32(&a, 3);
    TscSet_i32 b = tsc_set_create_i32();
    tsc_set_add_i32(&b, 1);
    tsc_set_add_i32(&b, 2);
    tsc_out_bool(tsc_set_is_superset_of_i32(a, b));
    tsc_out_ch('\n');
    tsc_out_bool(tsc_set_is_superset_of_i32(b, a));
    tsc_out_ch('\n');
    return 0;
}
