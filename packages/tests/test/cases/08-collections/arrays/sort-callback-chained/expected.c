#include "runtime.h"

typedef struct { double *data; size_t length; size_t capacity; } Array_f64;

static double _lambda_0_f64(void *_env, double a, double b) {
    return a - b;
}

static double _lambda_0_f64_adapter(double _p0, double _p1) {
    return _lambda_0_f64(((void *)0), _p0, _p1);
}

int main(void) {
    TSC_INIT();
    double _lit_1[] = {3, 1, 2};
    double *_d_2 = (double*)_tsc_arr_data_alloc(3 * sizeof(double));
    memcpy(_d_2, _lit_1, 3 * sizeof(double));
    Array_f64 _arrlit_3 = {.data = _d_2, .length = 3, .capacity = 3};
    tsc_out_u64((uint64_t)tsc_array_sort_f64(&_arrlit_3, _lambda_0_f64_adapter).length);
    tsc_out_ch('\n');
    return 0;
}
