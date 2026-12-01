#include "runtime.h"

int main(void) {
    TSC_INIT();
    TscMap_string_i32 m = tsc_map_create_string_i32();
    tsc_map_set_string_i32(&m, STR_LIT("a"), 1);
    tsc_out_bool(tsc_map_has_string_i32(&m, STR_LIT("a")));
    tsc_out_ch('\n');
    tsc_out_bool(tsc_map_has_string_i32(&m, STR_LIT("b")));
    tsc_out_ch('\n');
    return 0;
}
