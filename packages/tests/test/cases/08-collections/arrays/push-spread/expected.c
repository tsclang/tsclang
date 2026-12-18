#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;

int main(void) {
    TSC_INIT();
    int32_t _lit_0[] = {1, 2};
    int32_t *_d_1 = (int32_t*)_tsc_arr_data_alloc(2 * sizeof(int32_t));
    memcpy(_d_1, _lit_0, 2 * sizeof(int32_t));
    Array_i32 a = {.data = _d_1, .length = 2, .capacity = 2};
    int32_t _lit_2[] = {3, 4, 5};
    int32_t *_d_3 = (int32_t*)_tsc_arr_data_alloc(3 * sizeof(int32_t));
    memcpy(_d_3, _lit_2, 3 * sizeof(int32_t));
    Array_i32 b = {.data = _d_3, .length = 3, .capacity = 3};
    for (size_t _spi_4 = 0; _spi_4 < b.length; _spi_4++) {
        tsc_array_push_i32(&a, b.data[_spi_4]);
    }
    (a).length;
    tsc_out_u64((uint64_t)a.length);
    tsc_out_ch('\n');
    tsc_out_string(tsc_array_join_i32(a, STR_LIT(",")));
    tsc_out_ch('\n');
    tsc_out_u64((uint64_t)b.length);
    tsc_out_ch('\n');
    tsc_array_free_i32(&b);
    tsc_array_free_i32(&a);
    return 0;
}
