#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;

int main(void) {
    TSC_INIT();
    int32_t _lit_0[] = {10, 20, 30};
    int32_t *_d_1 = (int32_t*)_tsc_arr_data_alloc(3 * sizeof(int32_t));
    memcpy(_d_1, _lit_0, 3 * sizeof(int32_t));
    Array_i32 a = {.data = _d_1, .length = 3, .capacity = 3};
    Array_i32 b = tsc_array_slice_i32(a, 0, (int32_t)a.length);
    b.data[0] = 99;
    tsc_out_i32(a.data[0]);
    tsc_out_ch('\n');
    tsc_array_free_i32(&b);
    tsc_array_free_i32(&a);
    return 0;
}
