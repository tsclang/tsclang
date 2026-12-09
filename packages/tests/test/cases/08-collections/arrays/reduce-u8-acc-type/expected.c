#include "runtime.h"

static double _lambda_0_f64(void *_env, double acc, uint8_t x) {
    return acc + x;
}

static double _lambda_0_f64_adapter(double _p0, uint8_t _p1) {
    return _lambda_0_f64(((void *)0), _p0, _p1);
}

#ifndef tsc_array_reduce_u8_f64
#define tsc_array_reduce_u8_f64(arr, fn, init) ({ \
    Array_u8 _a_ = (arr); double _acc_ = (init); \
    for (size_t _i_ = 0; _i_ < _a_.length; _i_++) _acc_ = (fn)(_acc_, _a_.data[_i_]); \
    _acc_; \
})
#endif

int main(void) {
    TSC_INIT();
    uint8_t _lit_0[] = {1, 2, 3, 4, 5};
    uint8_t *_d_1 = (uint8_t*)_tsc_arr_data_alloc(5 * sizeof(uint8_t));
    memcpy(_d_1, _lit_0, 5 * sizeof(uint8_t));
    Array_u8 arr = {.data = _d_1, .length = 5, .capacity = 5};
    const double sum = tsc_array_reduce_u8_f64(arr, _lambda_0_f64_adapter, 0);
    tsc_out_f64((double)(sum));
    tsc_out_ch('\n');
    tsc_array_free_u8(&arr);
    return 0;
}
