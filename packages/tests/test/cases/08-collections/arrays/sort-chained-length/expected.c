#include "runtime.h"

typedef struct { double *data; size_t length; size_t capacity; } Array_f64;

int main(void) {
    TSC_INIT();
    double _lit_1[] = {3, 1, 2};
    double *_d_2 = (double*)_tsc_arr_data_alloc(3 * sizeof(double));
    memcpy(_d_2, _lit_1, 3 * sizeof(double));
    Array_f64 _arrlit_3 = {.data = _d_2, .length = 3, .capacity = 3};
    tsc_out_u64((uint64_t)tsc_array_sort_f64(&_arrlit_3, NULL).length);
    tsc_out_ch('\n');
    return 0;
}
