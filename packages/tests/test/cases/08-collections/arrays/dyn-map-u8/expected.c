#include "runtime.h"

typedef struct { double *data; size_t length; size_t capacity; } Array_f64;

static double _lambda_0_f64(void *_env, uint8_t x) {
    return x * 2;
}

static double _lambda_0_f64_adapter(uint8_t _p0) {
    return _lambda_0_f64(((void *)0), _p0);
}

#ifndef tsc_array_map_u8_f64
#define tsc_array_map_u8_f64(arr, fn) ({ \
    Array_u8 _a_ = (arr); \
    double *_d_ = (double*)_tsc_arr_data_alloc(_a_.length * sizeof(double)); \
    for (size_t _i_ = 0; _i_ < _a_.length; _i_++) _d_[_i_] = (fn)(_a_.data[_i_]); \
    (Array_f64){ .data = _d_, .length = _a_.length, .capacity = _a_.length }; \
})
#endif

int main(void) {
    TSC_INIT();
    uint8_t _lit_0[] = {1, 2, 3, 4, 5};
    uint8_t *_d_1 = (uint8_t*)_tsc_arr_data_alloc(5 * sizeof(uint8_t));
    memcpy(_d_1, _lit_0, 5 * sizeof(uint8_t));
    Array_u8 arr = {.data = _d_1, .length = 5, .capacity = 5};
    Array_f64 doubled = tsc_array_map_u8_f64(arr, _lambda_0_f64_adapter);
    tsc_out_f64((double)(doubled.data[0]));
    tsc_out_ch('\n');
    tsc_out_f64((double)(doubled.data[4]));
    tsc_out_ch('\n');
    tsc_array_free_f64(&doubled);
    tsc_array_free_u8(&arr);
    return 0;
}
