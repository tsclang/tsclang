#include "runtime.h"

int main(void) {
    TSC_INIT();
    TscMap_string_i32 m = tsc_map_create_string_i32();
    tsc_map_set_string_i32(&m, STR_LIT("a"), 10);
    const bool removed = tsc_map_delete_string_i32(&m, STR_LIT("a"));
    tsc_out_bool(removed);
    tsc_out_ch('\n');
    tsc_out_u64((uint64_t)m.size);
    tsc_out_ch('\n');
    return 0;
}
