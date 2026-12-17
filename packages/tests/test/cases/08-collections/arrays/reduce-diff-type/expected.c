#include "runtime.h"

typedef struct { double *data; size_t length; size_t capacity; } Array_f64;

static String _lambda_0_string(void *_env, String acc, int32_t x) {
    String _tsc_cat_2 = tsc_i32_to_string(x);
    String _ret_3 = tsc_string_concat(acc, _tsc_cat_2);
    tsc_string_release(_tsc_cat_2);
    return _ret_3;
}

static String _lambda_0_string_adapter(String _p0, int32_t _p1) {
    return _lambda_0_string(((void *)0), _p0, _p1);
}

int main(void) {
    TSC_INIT();
    double _lit_0[] = {1, 2, 3};
    double *_d_1 = (double*)_tsc_arr_data_alloc(3 * sizeof(double));
    memcpy(_d_1, _lit_0, 3 * sizeof(double));
    Array_f64 arr = {.data = _d_1, .length = 3, .capacity = 3};
    const String result = tsc_array_reduce_f64_string(arr, _lambda_0_string_adapter, STR_LIT(""));
    tsc_out_string(result);
    tsc_out_ch('\n');
    tsc_string_release(result);
    tsc_array_free_f64(&arr);
    return 0;
}
