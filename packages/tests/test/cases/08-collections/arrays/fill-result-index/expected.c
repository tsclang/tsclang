#include "runtime.h"

typedef struct { double *data; size_t length; size_t capacity; } Array_f64;

int main(void) {
    TSC_INIT();
    double _lit_1[] = {1, 2, 3};
    double *_d_2 = (double*)_tsc_arr_data_alloc(3 * sizeof(double));
    memcpy(_d_2, _lit_1, 3 * sizeof(double));
    Array_f64 _arrlit_3 = {.data = _d_2, .length = 3, .capacity = 3};
    Array_f64 f = tsc_array_fill_f64(&_arrlit_3, 7, 0, 2);
    tsc_out_f64((double)(f.data[0]));
    tsc_out_ch('\n');
    tsc_out_f64((double)(f.data[2]));
    tsc_out_ch('\n');
    tsc_array_free_f64(&f);
    return 0;
}
