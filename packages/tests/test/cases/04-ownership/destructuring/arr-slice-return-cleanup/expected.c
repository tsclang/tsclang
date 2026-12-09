#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;

Array_i32 getTail(void) {
    int32_t _lit_0[] = {1, 2, 3, 4};
    int32_t *_d_1 = (int32_t*)_tsc_arr_data_alloc(4 * sizeof(int32_t));
    memcpy(_d_1, _lit_0, 4 * sizeof(int32_t));
    Array_i32 arr = {.data = _d_1, .length = 4, .capacity = 4};
    Array_i32 _ret_2 = tsc_array_slice_i32(arr, 2, (int32_t)arr.length);
    tsc_array_free_i32(&arr);
    return _ret_2;
}

int main(void) {
    TSC_INIT();
    Array_i32 tail = getTail();
    tsc_out_i32(tail.data[0]);
    tsc_out_ch('\n');
    tsc_out_u64((uint64_t)tail.length);
    tsc_out_ch('\n');
    tsc_array_free_i32(&tail);
    return 0;
}
