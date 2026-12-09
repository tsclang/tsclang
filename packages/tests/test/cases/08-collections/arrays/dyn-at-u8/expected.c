#include "runtime.h"

#ifndef tsc_array_at_u8
#define tsc_array_at_u8(arr, idx) ({ \
    Array_u8 _a_ = (arr); int32_t _i_ = (idx); \
    if (_i_ < 0) _i_ = (int32_t)_a_.length + _i_; \
    _a_.data[(size_t)_i_]; \
})
#endif

int main(void) {
    TSC_INIT();
    uint8_t _lit_0[] = {10, 20, 30};
    uint8_t *_d_1 = (uint8_t*)_tsc_arr_data_alloc(3 * sizeof(uint8_t));
    memcpy(_d_1, _lit_0, 3 * sizeof(uint8_t));
    Array_u8 arr = {.data = _d_1, .length = 3, .capacity = 3};
    tsc_out_u32((unsigned)tsc_array_at_u8(arr, 0));
    tsc_out_ch('\n');
    tsc_out_u32((unsigned)tsc_array_at_u8(arr, -1));
    tsc_out_ch('\n');
    tsc_array_free_u8(&arr);
    return 0;
}
