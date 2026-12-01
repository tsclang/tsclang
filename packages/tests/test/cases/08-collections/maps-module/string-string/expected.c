#include "runtime.h"

typedef struct { bool has_value; String *value; } opt_ref_string;

int main(void) {
    TSC_INIT();
    TscMap_string_string m = tsc_map_create_string_string();
    tsc_map_set_string_string(&m, STR_LIT("name"), STR_LIT("Alice"));
    tsc_map_set_string_string(&m, STR_LIT("city"), STR_LIT("Wonderland"));
    tsc_out_str(tsc_map_get_ref_string_string(&m, STR_LIT("name")).has_value ? tsc_map_get_ref_string_string(&m, STR_LIT("name")).value->data : "null");
    tsc_out_ch('\n');
    tsc_out_u64((uint64_t)m.size);
    tsc_out_ch('\n');
    return 0;
}
