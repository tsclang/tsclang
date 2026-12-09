#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;

int main(void) {
    TSC_INIT();
    int32_t _lit_0[] = {1, 2, 3};
    int32_t *_d_1 = (int32_t*)_tsc_arr_data_alloc(3 * sizeof(int32_t));
    memcpy(_d_1, _lit_0, 3 * sizeof(int32_t));
    Array_i32 arr = {.data = _d_1, .length = 3, .capacity = 3};
    for (size_t _i_0 = 0; _i_0 < arr.length; _i_0++) {
        const int32_t item = arr.data[_i_0];
        tsc_out_i32(item);
        tsc_out_ch('\n');
    }
    arr.data[0] = 99;
    tsc_out_i32(arr.data[0]);
    tsc_out_ch('\n');
    tsc_array_free_i32(&arr);
    return 0;
}
