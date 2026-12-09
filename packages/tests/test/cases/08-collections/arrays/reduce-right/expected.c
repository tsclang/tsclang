#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;

static double _lambda_0_f64(void *_env, double acc, int32_t x) {
    return acc * 10 + x;
}

static double _lambda_0_f64_adapter(double _p0, int32_t _p1) {
    return _lambda_0_f64(((void *)0), _p0, _p1);
}

int main(void) {
    TSC_INIT();
    int32_t _lit_0[] = {1, 2, 3, 4};
    int32_t *_d_1 = (int32_t*)_tsc_arr_data_alloc(4 * sizeof(int32_t));
    memcpy(_d_1, _lit_0, 4 * sizeof(int32_t));
    Array_i32 arr = {.data = _d_1, .length = 4, .capacity = 4};
    const double result = tsc_array_reduce_right_i32_f64(arr, _lambda_0_f64_adapter, 0);
    tsc_out_f64((double)(result));
    tsc_out_ch('\n');
    tsc_array_free_i32(&arr);
    return 0;
}
