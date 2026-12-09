#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;

int32_t sum_i32_i32_i32(int32_t a, int32_t b, int32_t c) {
    return (int32_t)((uint32_t)(int32_t)((uint32_t)a + (uint32_t)b) + (uint32_t)c);
}

int main(void) {
    TSC_INIT();
    int32_t _lit_0[] = {1, 2, 3};
    int32_t *_d_1 = (int32_t*)_tsc_arr_data_alloc(3 * sizeof(int32_t));
    memcpy(_d_1, _lit_0, 3 * sizeof(int32_t));
    Array_i32 arr = {.data = _d_1, .length = 3, .capacity = 3};
    tsc_out_i32(sum_i32_i32_i32(arr.data[0], arr.data[1], arr.data[2]));
    tsc_out_ch('\n');
    tsc_array_free_i32(&arr);
    return 0;
}
