#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;

int32_t f_Array_i32(Array_i32 xs) {
    int32_t a = 0;
    int32_t out = a;
    a = xs.data[0];
    int32_t _ret_0 = (int32_t)((uint32_t)out + (uint32_t)a);
    tsc_array_free_i32(&xs);
    return _ret_0;
}

int main(void) {
    TSC_INIT();
    int32_t _lit_2[] = {10, 20};
    int32_t *_d_3 = (int32_t*)_tsc_arr_data_alloc(2 * sizeof(int32_t));
    memcpy(_d_3, _lit_2, 2 * sizeof(int32_t));
    Array_i32 _arrlit_4 = {.data = _d_3, .length = 2, .capacity = 2};
    tsc_out_i32(f_Array_i32(_arrlit_4));
    tsc_out_ch('\n');
    return 0;
}
