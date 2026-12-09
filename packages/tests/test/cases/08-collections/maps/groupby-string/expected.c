#include "runtime.h"

typedef struct { String _keys[64]; Array_string _vals[64]; size_t size; } TscMap_string_array_string;

static String _lambda_0_string(void *_env, String *s) {
    return tsc_string_char_at((*s), 0);
}

static String _lambda_0_string_adapter(String * _p0) {
    return _lambda_0_string(((void *)0), _p0);
}

int main(void) {
    TSC_INIT();
    String _lit_0[] = {STR_LIT("apple"), STR_LIT("avocado"), STR_LIT("banana"), STR_LIT("blueberry"), STR_LIT("cherry")};
    String *_d_1 = (String*)_tsc_arr_data_alloc(5 * sizeof(String));
    memcpy(_d_1, _lit_0, 5 * sizeof(String));
    Array_string arr = {.data = _d_1, .length = 5, .capacity = 5};
    TscMap_string_array_string grouped = tsc_map_group_by_string(arr, _lambda_0_string_adapter);
    tsc_out_u64((uint64_t)grouped.size);
    tsc_out_ch('\n');
    tsc_array_free_string(&arr);
    return 0;
}
