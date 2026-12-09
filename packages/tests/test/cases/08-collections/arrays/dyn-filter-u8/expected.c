#include "runtime.h"

static bool _lambda_0_bool(void *_env, uint8_t x) {
    return fmod(x, 2) == 0;
}

static bool _lambda_0_bool_adapter(uint8_t _p0) {
    return _lambda_0_bool(((void *)0), _p0);
}

#ifndef tsc_array_filter_u8
#define tsc_array_filter_u8(arr, pred) ({ \
    Array_u8 _a_ = (arr); \
    Array_u8 _r_ = {NULL, 0, 0}; \
    for (size_t _i_ = 0; _i_ < _a_.length; _i_++) { \
        if ((pred)(_a_.data[_i_])) { \
            if (_r_.length >= _r_.capacity) { \
                size_t _nc_ = _r_.capacity == 0 ? 8 : _r_.capacity * 2; \
                _r_.data = (uint8_t*)_tsc_arr_data_realloc(_r_.data, _nc_ * sizeof(uint8_t)); _r_.capacity = _nc_; \
            } \
            _r_.data[_r_.length++] = _a_.data[_i_]; \
        } \
    } \
    _r_; \
})
#endif

int main(void) {
    TSC_INIT();
    uint8_t _lit_0[] = {1, 2, 3, 4, 5};
    uint8_t *_d_1 = (uint8_t*)_tsc_arr_data_alloc(5 * sizeof(uint8_t));
    memcpy(_d_1, _lit_0, 5 * sizeof(uint8_t));
    Array_u8 arr = {.data = _d_1, .length = 5, .capacity = 5};
    Array_u8 evens = tsc_array_filter_u8(arr, _lambda_0_bool_adapter);
    tsc_out_u64((uint64_t)evens.length);
    tsc_out_ch('\n');
    tsc_out_u32((unsigned)evens.data[0]);
    tsc_out_ch('\n');
    tsc_array_free_u8(&evens);
    tsc_array_free_u8(&arr);
    return 0;
}
