#include "runtime.h"

typedef struct { double *data; size_t length; size_t capacity; } Array_f64;

static Array_f64 arr;

static void _lambda_0_void(void *_env) {
    arr.data[0] = 9.0;
}

static Array_f64 arr = {0};

int main(void) {
    TSC_INIT();
    double _lit_0[] = {1, 2, 3};
    double *_d_1 = (double*)_tsc_arr_data_alloc(3 * sizeof(double));
    memcpy(_d_1, _lit_0, 3 * sizeof(double));
    arr = (Array_f64){.data = _d_1, .length = 3, .capacity = 3};
    tsc_closure fn = {.env = NULL, .fn = (void*)_lambda_0_void};
    ((void (*)(void *))fn.fn)(fn.env);
    tsc_out_f64((double)(arr.data[0]));
    tsc_out_ch('\n');
    tsc_out_f64((double)(arr.data[1]));
    tsc_out_ch('\n');
    tsc_out_f64((double)(arr.data[2]));
    tsc_out_ch('\n');
    return 0;
}
