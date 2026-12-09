#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;

int32_t sumPair(int32_t *_arr) {
    int32_t a = _arr[0];
    int32_t b = _arr[1];
    return (int32_t)((uint32_t)a + (uint32_t)b);
}

int main(void) {
    TSC_INIT();
    int32_t _lit_0[] = {3, 4};
    int32_t *_d_1 = (int32_t*)_tsc_arr_data_alloc(2 * sizeof(int32_t));
    memcpy(_d_1, _lit_0, 2 * sizeof(int32_t));
    Array_i32 arr = {.data = _d_1, .length = 2, .capacity = 2};
    tsc_out_i32(sumPair(arr.data));
    tsc_out_ch('\n');
    tsc_array_free_i32(&arr);
    return 0;
}
