#include "runtime.h"

typedef struct { double *data; size_t length; size_t capacity; } Array_f64;
typedef struct { bool has_value; double *value; } opt_ref_f64;

static bool _lambda_0_bool(void *_env, double x) {
    return x > 2;
}

static bool _lambda_0_bool_adapter(double _p0) {
    return _lambda_0_bool(((void *)0), _p0);
}

int main(void) {
    TSC_INIT();
    double _lit_0[] = {1, 2, 3, 4};
    double *_d_1 = (double*)_tsc_arr_data_alloc(4 * sizeof(double));
    memcpy(_d_1, _lit_0, 4 * sizeof(double));
    Array_f64 arr = {.data = _d_1, .length = 4, .capacity = 4};
    opt_ref_f64 found = tsc_array_find_last_f64(arr, _lambda_0_bool_adapter);
    tsc_out_str(found.has_value ? tsc_dtoa((double)(*found.value)) : "null");
    tsc_out_ch('\n');
    tsc_array_free_f64(&arr);
    return 0;
}
