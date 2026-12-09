#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;

Array_i32 tail_Array_i32(Array_i32 arr) {
    const int32_t _ = arr.data[0];
    Array_i32 rest = tsc_array_slice_i32(arr, 1, (int32_t)arr.length);
    tsc_array_free_i32(&arr);
    return rest;
}

int main(void) {
    TSC_INIT();
    int32_t _lit_1[] = {10, 20, 30};
    int32_t *_d_2 = (int32_t*)_tsc_arr_data_alloc(3 * sizeof(int32_t));
    memcpy(_d_2, _lit_1, 3 * sizeof(int32_t));
    Array_i32 _arrlit_3 = {.data = _d_2, .length = 3, .capacity = 3};
    Array_i32 result = tail_Array_i32(_arrlit_3);
    tsc_out_i32(result.data[0]);
    tsc_out_ch('\n');
    tsc_out_i32(result.data[1]);
    tsc_out_ch('\n');
    tsc_out_u64((uint64_t)result.length);
    tsc_out_ch('\n');
    tsc_array_free_i32(&result);
    return 0;
}
