#include "runtime.h"

typedef struct { double *data; size_t length; size_t capacity; } Array_f64;

static Array_f64 _lambda_0_Array_f64(void *_env, double x) {
    double *_arr_data_2 = (double*)_tsc_arr_data_alloc(2 * sizeof(double));
    _arr_data_2[0] = x;
    _arr_data_2[1] = x * 10;
    return (Array_f64){.data = _arr_data_2, .length = 2, .capacity = 2};
}

static Array_f64 _lambda_0_Array_f64_adapter(double _p0) {
    return _lambda_0_Array_f64(((void *)0), _p0);
}

int main(void) {
    TSC_INIT();
    double _lit_0[] = {1, 2, 3};
    double *_d_1 = (double*)_tsc_arr_data_alloc(3 * sizeof(double));
    memcpy(_d_1, _lit_0, 3 * sizeof(double));
    Array_f64 arr = {.data = _d_1, .length = 3, .capacity = 3};
    Array_f64 result = tsc_array_flat_map_f64_f64(arr, _lambda_0_Array_f64_adapter);
    tsc_out_u64((uint64_t)result.length);
    tsc_out_ch('\n');
    tsc_out_f64((double)(result.data[1]));
    tsc_out_ch('\n');
    tsc_array_free_f64(&result);
    tsc_array_free_f64(&arr);
    return 0;
}
