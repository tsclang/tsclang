#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;

static inline bool tsc_array_eq_i32(Array_i32 a, Array_i32 b) {
    if (a.length != b.length) return false;
    if (a.length == 0) return true;
    return memcmp(a.data, b.data, a.length * sizeof(int32_t)) == 0;
}

int main(void) {
    TSC_INIT();
    int32_t _lit_0[] = {1, 2};
    int32_t *_d_1 = (int32_t*)_tsc_arr_data_alloc(2 * sizeof(int32_t));
    memcpy(_d_1, _lit_0, 2 * sizeof(int32_t));
    Array_i32 a = {.data = _d_1, .length = 2, .capacity = 2};
    int32_t _lit_2[] = {1, 2};
    int32_t *_d_3 = (int32_t*)_tsc_arr_data_alloc(2 * sizeof(int32_t));
    memcpy(_d_3, _lit_2, 2 * sizeof(int32_t));
    Array_i32 b = {.data = _d_3, .length = 2, .capacity = 2};
    int32_t _lit_4[] = {1};
    int32_t *_d_5 = (int32_t*)_tsc_arr_data_alloc(1 * sizeof(int32_t));
    memcpy(_d_5, _lit_4, 1 * sizeof(int32_t));
    Array_i32 c = {.data = _d_5, .length = 1, .capacity = 1};
    Array_i32 d = {.data = NULL, .length = 0, .capacity = 0};
    Array_i32 e = {.data = NULL, .length = 0, .capacity = 0};
    int32_t _lit_6[] = {2, 1};
    int32_t *_d_7 = (int32_t*)_tsc_arr_data_alloc(2 * sizeof(int32_t));
    memcpy(_d_7, _lit_6, 2 * sizeof(int32_t));
    Array_i32 f = {.data = _d_7, .length = 2, .capacity = 2};
    tsc_out_bool(tsc_array_eq_i32(a, b));
    tsc_out_ch('\n');
    tsc_out_bool(tsc_array_eq_i32(a, c));
    tsc_out_ch('\n');
    tsc_out_bool(!tsc_array_eq_i32(a, c));
    tsc_out_ch('\n');
    tsc_out_bool(tsc_array_eq_i32(a, f));
    tsc_out_ch('\n');
    tsc_out_bool(tsc_array_eq_i32(d, e));
    tsc_out_ch('\n');
    tsc_out_bool(!tsc_array_eq_i32(d, e));
    tsc_out_ch('\n');
    tsc_array_free_i32(&f);
    tsc_array_free_i32(&c);
    tsc_array_free_i32(&b);
    tsc_array_free_i32(&a);
    return 0;
}
