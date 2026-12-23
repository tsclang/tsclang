#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;

int main(void) {
    TSC_INIT();
    int32_t _lit_0[] = {1, 2};
    int32_t *_d_1 = (int32_t*)_tsc_arr_data_alloc(2 * sizeof(int32_t));
    memcpy(_d_1, _lit_0, 2 * sizeof(int32_t));
    Array_i32 g = {.data = _d_1, .length = 2, .capacity = 2};
    tsc_array_unshift_i32(&g, 0);
    tsc_out_u64((uint64_t)g.length);
    tsc_out_ch('\n');
    tsc_out_i32(g.data[0]);
    tsc_out_ch('\n');
    tsc_out_i32(tsc_array_get_checked_i32(g, 2));
    tsc_out_ch('\n');
    tsc_array_free_i32(&g);
    return 0;
}
