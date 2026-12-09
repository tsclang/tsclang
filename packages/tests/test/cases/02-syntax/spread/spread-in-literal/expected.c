#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;

int main(void) {
    TSC_INIT();
    int32_t _lit_0[] = {1, 2};
    int32_t *_d_1 = (int32_t*)_tsc_arr_data_alloc(2 * sizeof(int32_t));
    memcpy(_d_1, _lit_0, 2 * sizeof(int32_t));
    Array_i32 a = {.data = _d_1, .length = 2, .capacity = 2};
    int32_t _lit_2[] = {3, 4};
    int32_t *_d_3 = (int32_t*)_tsc_arr_data_alloc(2 * sizeof(int32_t));
    memcpy(_d_3, _lit_2, 2 * sizeof(int32_t));
    Array_i32 b = {.data = _d_3, .length = 2, .capacity = 2};
    int32_t _lit_4[] = {a.data[0], a.data[1], b.data[0], b.data[1]};
    int32_t *_d_5 = (int32_t*)_tsc_arr_data_alloc(4 * sizeof(int32_t));
    memcpy(_d_5, _lit_4, 4 * sizeof(int32_t));
    Array_i32 c = {.data = _d_5, .length = 4, .capacity = 4};
    tsc_out_i32(c.data[0]);
    tsc_out_ch('\n');
    tsc_out_i32(c.data[1]);
    tsc_out_ch('\n');
    tsc_out_i32(c.data[2]);
    tsc_out_ch('\n');
    tsc_out_i32(c.data[3]);
    tsc_out_ch('\n');
    tsc_array_free_i32(&c);
    tsc_array_free_i32(&b);
    tsc_array_free_i32(&a);
    return 0;
}
