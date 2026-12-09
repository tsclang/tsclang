#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;

int main(void) {
    TSC_INIT();
    int32_t _lit_0[] = {1, 2, 3, 4, 5};
    int32_t *_d_1 = (int32_t*)_tsc_arr_data_alloc(5 * sizeof(int32_t));
    memcpy(_d_1, _lit_0, 5 * sizeof(int32_t));
    Array_i32 arr = {.data = _d_1, .length = 5, .capacity = 5};
    tsc_array_fill_i32(&arr, 9, 1, 3);
    tsc_out_i32(arr.data[0]);
    tsc_out_ch('\n');
    tsc_out_i32(arr.data[1]);
    tsc_out_ch('\n');
    tsc_out_i32(arr.data[2]);
    tsc_out_ch('\n');
    tsc_out_i32(arr.data[3]);
    tsc_out_ch('\n');
    tsc_array_free_i32(&arr);
    return 0;
}
