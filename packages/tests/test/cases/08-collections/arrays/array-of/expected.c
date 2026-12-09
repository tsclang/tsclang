#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;

int main(void) {
    TSC_INIT();
    int32_t _of_0_0 = 10;
    int32_t _of_0_1 = 20;
    int32_t _of_0_2 = 30;
    int32_t _lit_1[] = {_of_0_0, _of_0_1, _of_0_2};
    int32_t *_d_2 = (int32_t*)_tsc_arr_data_alloc(3 * sizeof(int32_t));
    memcpy(_d_2, _lit_1, 3 * sizeof(int32_t));
    Array_i32 _of_0 = {.data = _d_2, .length = 3, .capacity = 3};
    Array_i32 arr = _of_0;
    tsc_out_u64((uint64_t)arr.length);
    tsc_out_ch('\n');
    tsc_out_i32(arr.data[0]);
    tsc_out_ch('\n');
    tsc_out_i32(arr.data[2]);
    tsc_out_ch('\n');
    tsc_array_free_i32(&arr);
    return 0;
}
