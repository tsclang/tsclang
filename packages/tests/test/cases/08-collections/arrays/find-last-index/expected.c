#include "runtime.h"

typedef struct { double *data; size_t length; size_t capacity; } Array_f64;

static bool _lambda_0_bool(void *_env, double x) {
    return x > 2;
}

static bool _lambda_0_bool_adapter(double _p0) {
    return _lambda_0_bool(((void *)0), _p0);
}

static bool _lambda_1_bool(void *_env, double x) {
    return x > 10;
}

static bool _lambda_1_bool_adapter(double _p0) {
    return _lambda_1_bool(((void *)0), _p0);
}

int main(void) {
    TSC_INIT();
    double _arr_data_0[] = {1, 2, 3, 4};
    Array_f64 arr = (Array_f64){.data = _arr_data_0, .length = 4, .capacity = 4};
    tsc_out_i32((int)tsc_array_find_last_index_f64(arr, _lambda_0_bool_adapter));
    tsc_out_ch('\n');
    tsc_out_i32((int)tsc_array_find_last_index_f64(arr, _lambda_1_bool_adapter));
    tsc_out_ch('\n');
    return 0;
}
