#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;
typedef struct { int32_t *ptr; size_t length; } MutSlice_i32;

int main(void) {
    TSC_INIT();
    int32_t _lit_0[] = {1, 2, 3, 4, 5};
    int32_t *_d_1 = (int32_t*)_tsc_arr_data_alloc(5 * sizeof(int32_t));
    memcpy(_d_1, _lit_0, 5 * sizeof(int32_t));
    Array_i32 arr = {.data = _d_1, .length = 5, .capacity = 5};
    MutSlice_i32 ms = (MutSlice_i32){ .ptr = arr.data + (0), .length = (size_t)(3) - (0) };
    ms.ptr[1] = 99;
    tsc_out_i32(arr.data[1]);
    tsc_out_ch('\n');
    tsc_out_i32(ms.ptr[0]);
    tsc_out_ch('\n');
    tsc_out_i32(ms.ptr[2]);
    tsc_out_ch('\n');
    tsc_array_free_i32(&arr);
    return 0;
}
