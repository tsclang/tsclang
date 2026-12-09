#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;

void process_Array_i32(Array_i32 arr) {
    Array_i32 sub = tsc_array_slice_i32(arr, 0, 2);
    tsc_out_i32(arr.data[0]);
    tsc_out_ch('\n');
    tsc_out_i32(sub.data[1]);
    tsc_out_ch('\n');
    tsc_array_free_i32(&sub);
    tsc_array_free_i32(&arr);
}

int main(void) {
    TSC_INIT();
    int32_t _lit_1[] = {10, 20, 30};
    int32_t *_d_2 = (int32_t*)_tsc_arr_data_alloc(3 * sizeof(int32_t));
    memcpy(_d_2, _lit_1, 3 * sizeof(int32_t));
    Array_i32 _arrlit_3 = {.data = _d_2, .length = 3, .capacity = 3};
    process_Array_i32(_arrlit_3);
    return 0;
}
