#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;

Array_i32 mk(void) {
    int32_t _lit_1[] = {10, 20};
    int32_t *_d_2 = (int32_t*)_tsc_arr_data_alloc(2 * sizeof(int32_t));
    memcpy(_d_2, _lit_1, 2 * sizeof(int32_t));
    Array_i32 _arrlit_3 = {.data = _d_2, .length = 2, .capacity = 2};
    return _arrlit_3;
}

int main(void) {
    TSC_INIT();
    Array_i32 a = {.data = NULL, .length = 0, .capacity = 0};
    int32_t _lit_4[] = {1, 2, 3};
    int32_t *_d_5 = (int32_t*)_tsc_arr_data_alloc(3 * sizeof(int32_t));
    memcpy(_d_5, _lit_4, 3 * sizeof(int32_t));
    Array_i32 b = {.data = _d_5, .length = 3, .capacity = 3};
    tsc_array_push_i32(&a, 0);
    for (size_t _spi_6 = 0; _spi_6 < b.length; _spi_6++) {
        tsc_array_push_i32(&a, b.data[_spi_6]);
    }
    tsc_array_push_i32(&a, 6);
    Array_i32 _spread_7 = mk();
    for (size_t _spi_8 = 0; _spi_8 < _spread_7.length; _spi_8++) {
        tsc_array_push_i32(&a, _spread_7.data[_spi_8]);
    }
    (a).length;
    tsc_out_u64((uint64_t)a.length);
    tsc_out_ch('\n');
    tsc_out_string(tsc_array_join_i32(a, STR_LIT(",")));
    tsc_out_ch('\n');
    tsc_array_free_i32(&a);
    tsc_array_free_i32(&b);
    return 0;
}
