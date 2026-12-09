#include "runtime.h"

int main(void) {
    TSC_INIT();
    TscMap_string_string m = tsc_map_create_string_string();
    tsc_map_set_string_string(&m, STR_LIT("a"), STR_LIT("apple"));
    tsc_map_set_string_string(&m, STR_LIT("b"), STR_LIT("banana"));
    Array_string keys = tsc_map_keys_string_string(&m);
    tsc_out_u64((uint64_t)keys.length);
    tsc_out_ch('\n');
    Array_string vals = tsc_map_values_string_string(&m);
    tsc_out_u64((uint64_t)vals.length);
    tsc_out_ch('\n');
    tsc_array_free_string(&vals);
    tsc_array_free_string(&keys);
    return 0;
}
