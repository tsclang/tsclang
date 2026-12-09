#include "runtime.h"

typedef struct { double *data; size_t length; size_t capacity; } Array_f64;

static inline bool tsc_array_eq_f64(Array_f64 a, Array_f64 b) {
    if (a.length != b.length) return false;
    if (a.length == 0) return true;
    for (size_t _i_ = 0; _i_ < a.length; _i_++) { if (a.data[_i_] != b.data[_i_]) return false; } return true;
}

int main(void) {
    TSC_INIT();
    double _lit_0[] = {NAN, 0.0};
    double *_d_1 = (double*)_tsc_arr_data_alloc(2 * sizeof(double));
    memcpy(_d_1, _lit_0, 2 * sizeof(double));
    Array_f64 a = {.data = _d_1, .length = 2, .capacity = 2};
    double _lit_2[] = {NAN, 0.0};
    double *_d_3 = (double*)_tsc_arr_data_alloc(2 * sizeof(double));
    memcpy(_d_3, _lit_2, 2 * sizeof(double));
    Array_f64 b = {.data = _d_3, .length = 2, .capacity = 2};
    tsc_out_bool(tsc_array_eq_f64(a, b));
    tsc_out_ch('\n');
    tsc_out_bool(!tsc_array_eq_f64(a, b));
    tsc_out_ch('\n');
    double _lit_4[] = {0.0};
    double *_d_5 = (double*)_tsc_arr_data_alloc(1 * sizeof(double));
    memcpy(_d_5, _lit_4, 1 * sizeof(double));
    Array_f64 z1 = {.data = _d_5, .length = 1, .capacity = 1};
    double _lit_6[] = {-0.0};
    double *_d_7 = (double*)_tsc_arr_data_alloc(1 * sizeof(double));
    memcpy(_d_7, _lit_6, 1 * sizeof(double));
    Array_f64 z2 = {.data = _d_7, .length = 1, .capacity = 1};
    tsc_out_bool(tsc_array_eq_f64(z1, z2));
    tsc_out_ch('\n');
    tsc_array_free_f64(&z2);
    tsc_array_free_f64(&z1);
    tsc_array_free_f64(&b);
    tsc_array_free_f64(&a);
    return 0;
}
