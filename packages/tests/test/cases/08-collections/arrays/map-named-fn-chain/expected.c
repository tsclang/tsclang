#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;
typedef struct { double *data; size_t length; size_t capacity; } Array_f64;

static bool _lambda_0_bool(void *_env, double x) {
    return x > 4.0;
}

static bool _lambda_0_bool_adapter(double _p0) {
    return _lambda_0_bool(((void *)0), _p0);
}

double scale_i32(int32_t x) {
    return x * 2.0;
}

int main(void) {
    TSC_INIT();
    int32_t _lit_0[] = {1, 2, 3, 4, 5};
    int32_t *_d_1 = (int32_t*)_tsc_arr_data_alloc(5 * sizeof(int32_t));
    memcpy(_d_1, _lit_0, 5 * sizeof(int32_t));
    Array_i32 arr = {.data = _d_1, .length = 5, .capacity = 5};
    Array_f64 _chain_2 = tsc_array_map_i32_f64(arr, scale_i32);
    Array_f64 result = tsc_array_filter_f64(_chain_2, _lambda_0_bool_adapter);
    tsc_out_u64((uint64_t)result.length);
    tsc_out_ch('\n');
    tsc_array_free_f64(&result);
    tsc_array_free_i32(&arr);
    return 0;
}
