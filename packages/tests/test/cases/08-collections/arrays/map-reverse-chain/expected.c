#include "runtime.h"

typedef struct { double *data; size_t length; size_t capacity; } Array_f64;

static double _lambda_0_f64(void *_env, double x) {
    return x * 2;
}

static double _lambda_0_f64_adapter(double _p0) {
    return _lambda_0_f64(((void *)0), _p0);
}

int main(void) {
    TSC_INIT();
    double _lit_1[] = {1, 2, 3};
    double *_d_2 = (double*)_tsc_arr_data_alloc(3 * sizeof(double));
    memcpy(_d_2, _lit_1, 3 * sizeof(double));
    Array_f64 _arrlit_3 = {.data = _d_2, .length = 3, .capacity = 3};
    Array_f64 _chain_4 = tsc_array_map_f64_f64(_arrlit_3, _lambda_0_f64_adapter);
    Array_f64 rt = tsc_array_reverse_f64(&_chain_4);
    tsc_out_f64((double)(rt.data[0]));
    tsc_out_ch('\n');
    tsc_array_free_f64(&rt);
    return 0;
}
