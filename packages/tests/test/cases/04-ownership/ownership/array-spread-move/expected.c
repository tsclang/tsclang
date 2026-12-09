#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;

int main(void) {
    TSC_INIT();
    int32_t _lit_0[] = {1, 2, 3};
    int32_t *_d_1 = (int32_t*)_tsc_arr_data_alloc(3 * sizeof(int32_t));
    memcpy(_d_1, _lit_0, 3 * sizeof(int32_t));
    Array_i32 a = {.data = _d_1, .length = 3, .capacity = 3};
    int32_t _lit_2[] = {a.data[0], a.data[1], a.data[2], 4, 5};
    int32_t *_d_3 = (int32_t*)_tsc_arr_data_alloc(5 * sizeof(int32_t));
    memcpy(_d_3, _lit_2, 5 * sizeof(int32_t));
    Array_i32 b = {.data = _d_3, .length = 5, .capacity = 5};
    tsc_out_u64((uint64_t)b.length);
    tsc_out_ch('\n');
    tsc_out_i32(b.data[3]);
    tsc_out_ch('\n');
    tsc_array_free_i32(&b);
    tsc_array_free_i32(&a);
    return 0;
}
