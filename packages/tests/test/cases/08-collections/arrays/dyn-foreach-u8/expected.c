#include "runtime.h"

static void _lambda_0_void(void *_env, uint8_t x) {
    tsc_out_u32((unsigned)x);
    tsc_out_ch('\n');
}

static void _lambda_0_void_adapter(uint8_t _p0) {
    _lambda_0_void(((void *)0), _p0);
}

#ifndef tsc_array_foreach_u8
#define tsc_array_foreach_u8(arr, fn) do { \
    Array_u8 _a_ = (arr); \
    for (size_t _i_ = 0; _i_ < _a_.length; _i_++) (fn)(_a_.data[_i_]); \
} while(0)
#endif

int main(void) {
    TSC_INIT();
    uint8_t _lit_0[] = {10, 20, 30};
    uint8_t *_d_1 = (uint8_t*)_tsc_arr_data_alloc(3 * sizeof(uint8_t));
    memcpy(_d_1, _lit_0, 3 * sizeof(uint8_t));
    Array_u8 arr = {.data = _d_1, .length = 3, .capacity = 3};
    tsc_array_foreach_u8(arr, _lambda_0_void_adapter);
    tsc_array_free_u8(&arr);
    return 0;
}
