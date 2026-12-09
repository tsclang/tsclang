#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;

int main(void) {
    TSC_INIT();
    int32_t _lit_0[] = {10, 20};
    int32_t *_d_1 = (int32_t*)_tsc_arr_data_alloc(2 * sizeof(int32_t));
    memcpy(_d_1, _lit_0, 2 * sizeof(int32_t));
    Array_i32 arr = {.data = _d_1, .length = 2, .capacity = 2};
    double _obj_x = 1;
    double _obj_y = 2;
    double x = _obj_x;
    int32_t a = arr.data[0];
    tsc_out_f64((double)(x + a));
    tsc_out_ch('\n');
    tsc_array_free_i32(&arr);
    return 0;
}
