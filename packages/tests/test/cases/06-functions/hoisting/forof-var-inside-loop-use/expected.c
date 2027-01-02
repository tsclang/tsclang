#include "runtime.h"

typedef struct { double *data; size_t length; size_t capacity; } Array_f64;

int32_t f(void) {
    int32_t acc = 0;
    double _lit_1[] = {1, 2, 3};
    double *_d_2 = (double*)_tsc_arr_data_alloc(3 * sizeof(double));
    memcpy(_d_2, _lit_1, 3 * sizeof(double));
    Array_f64 _arrlit_3 = {.data = _d_2, .length = 3, .capacity = 3};
    for (size_t _i_0 = 0; _i_0 < _arrlit_3.length; _i_0++) {
        int32_t x = _arrlit_3.data[_i_0];
        acc = (int32_t)((uint32_t)acc + (uint32_t)x);
    }
    return acc;
}

int main(void) {
    TSC_INIT();
    tsc_out_i32(f());
    tsc_out_ch('\n');
    return 0;
}
