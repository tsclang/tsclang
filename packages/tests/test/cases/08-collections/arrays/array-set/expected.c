#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;

int main(void) {
    TSC_INIT();
    int32_t _lit_0[] = {0, 0, 0, 0, 0};
    int32_t *_d_1 = (int32_t*)_tsc_arr_data_alloc(5 * sizeof(int32_t));
    memcpy(_d_1, _lit_0, 5 * sizeof(int32_t));
    Array_i32 a = {.data = _d_1, .length = 5, .capacity = 5};
    int32_t _lit_2[] = {10, 20, 30};
    int32_t *_d_3 = (int32_t*)_tsc_arr_data_alloc(3 * sizeof(int32_t));
    memcpy(_d_3, _lit_2, 3 * sizeof(int32_t));
    Array_i32 b = {.data = _d_3, .length = 3, .capacity = 3};
    tsc_array_set_i32(&a, b, 1);
    tsc_out_i32(a.data[0]);
    tsc_out_ch('\n');
    tsc_out_i32(a.data[1]);
    tsc_out_ch('\n');
    tsc_out_i32(a.data[2]);
    tsc_out_ch('\n');
    tsc_out_i32(a.data[3]);
    tsc_out_ch('\n');
    tsc_array_free_i32(&b);
    tsc_array_free_i32(&a);
    return 0;
}
