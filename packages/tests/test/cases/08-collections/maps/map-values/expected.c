#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;

int main(void) {
    TSC_INIT();
    TscMap_string_i32 m = tsc_map_create_string_i32();
    tsc_map_set_string_i32(&m, STR_LIT("a"), 10);
    tsc_map_set_string_i32(&m, STR_LIT("b"), 20);
    Array_i32 vals = tsc_map_values_string_i32(&m);
    tsc_out_u64((uint64_t)vals.length);
    tsc_out_ch('\n');
    tsc_out_i32((int32_t)((uint32_t)vals.data[0] + (uint32_t)vals.data[1]));
    tsc_out_ch('\n');
    tsc_array_free_i32(&vals);
    return 0;
}
