#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;

int32_t third(int32_t *_arr) {
    int32_t c = _arr[2];
    return c;
}

int main(void) {
    TSC_INIT();
    int32_t _lit_0[] = {1, 2, 7};
    int32_t *_d_1 = (int32_t*)_tsc_arr_data_alloc(3 * sizeof(int32_t));
    memcpy(_d_1, _lit_0, 3 * sizeof(int32_t));
    Array_i32 arr = {.data = _d_1, .length = 3, .capacity = 3};
    tsc_out_i32(third(arr.data));
    tsc_out_ch('\n');
    tsc_array_free_i32(&arr);
    return 0;
}
