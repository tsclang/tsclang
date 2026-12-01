#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;
typedef struct { Array_i32 *data; size_t length; size_t capacity; } Array_Array_i32;

int main(void) {
    TSC_INIT();
    int32_t _arr_data_1[] = {1, 2};
    int32_t _arr_data_2[] = {3, 4, 5};
    int32_t _arr_data_3[] = {6};
    Array_i32 _lit_0[] = {(Array_i32){.data = _arr_data_1, .length = 2, .capacity = 2}, (Array_i32){.data = _arr_data_2, .length = 3, .capacity = 3}, (Array_i32){.data = _arr_data_3, .length = 1, .capacity = 1}};
    Array_Array_i32 arr = {.data = _lit_0, .length = 3, .capacity = 3};
    Array_i32 flat = tsc_array_flat_Array_i32(arr);
    tsc_out_u64((uint64_t)flat.length);
    tsc_out_ch('\n');
    tsc_out_i32(flat.data[0]);
    tsc_out_ch('\n');
    tsc_out_i32(flat.data[4]);
    tsc_out_ch('\n');
    return 0;
}
