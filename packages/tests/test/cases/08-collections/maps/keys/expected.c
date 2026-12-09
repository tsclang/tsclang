#include "runtime.h"

int main(void) {
    TSC_INIT();
    TscMap_string_i32 m = tsc_map_create_string_i32();
    tsc_map_set_string_i32(&m, STR_LIT("a"), 1);
    tsc_map_set_string_i32(&m, STR_LIT("b"), 2);
    Array_string ks = tsc_map_keys_string_i32(&m);
    tsc_out_u64((uint64_t)ks.length);
    tsc_out_ch('\n');
    tsc_array_free_string(&ks);
    return 0;
}
