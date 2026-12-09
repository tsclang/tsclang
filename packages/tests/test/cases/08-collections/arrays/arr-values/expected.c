#include "runtime.h"

typedef struct { double *data; size_t length; size_t capacity; } Array_f64;

int main(void) {
    TSC_INIT();
    double _lit_0[] = {1, 2, 3};
    double *_d_1 = (double*)_tsc_arr_data_alloc(3 * sizeof(double));
    memcpy(_d_1, _lit_0, 3 * sizeof(double));
    Array_f64 arr = {.data = _d_1, .length = 3, .capacity = 3};
    Array_f64 v = tsc_array_values_f64(arr);
    tsc_out_u64((uint64_t)v.length);
    tsc_out_ch('\n');
    tsc_out_f64((double)(v.data[0]));
    tsc_out_ch('\n');
    tsc_out_f64((double)(v.data[2]));
    tsc_out_ch('\n');
    tsc_array_free_f64(&v);
    tsc_array_free_f64(&arr);
    return 0;
}
