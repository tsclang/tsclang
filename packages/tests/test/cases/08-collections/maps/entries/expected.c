#include "runtime.h"

typedef struct { String key; int32_t value; } MapEntry_string_i32;
typedef struct { MapEntry_string_i32 *data; size_t length; size_t capacity; } Array_MapEntry_string_i32;

int main(void) {
    TSC_INIT();
    TscMap_string_i32 m = tsc_map_create_string_i32();
    tsc_map_set_string_i32(&m, STR_LIT("a"), 1);
    tsc_map_set_string_i32(&m, STR_LIT("b"), 2);
    Array_MapEntry_string_i32 entries = tsc_map_entries_string_i32(&m);
    tsc_out_u64((uint64_t)entries.length);
    tsc_out_ch('\n');
    return 0;
}
