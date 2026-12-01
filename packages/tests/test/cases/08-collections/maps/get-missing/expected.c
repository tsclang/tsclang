#include "runtime.h"

typedef struct { bool has_value; int32_t *value; } opt_ref_i32;

int main(void) {
    TSC_INIT();
    TscMap_string_i32 m = tsc_map_create_string_i32();
    opt_ref_i32 v = tsc_map_get_ref_string_i32(&m, STR_LIT("missing"));
    tsc_out_str(v.has_value ? "some" : "null");
    tsc_out_ch('\n');
    return 0;
}
