#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;

static bool _lambda_0_bool(void *_env, int32_t x) {
    return fmod(x, 2) == 0;
}

static bool _lambda_0_bool_adapter(int32_t _p0) {
    return _lambda_0_bool(((void *)0), _p0);
}

int main(void) {
    TSC_INIT();
    int32_t _lit_0[] = {1, 2, 3, 4, 5};
    int32_t *_d_1 = (int32_t*)_tsc_arr_data_alloc(5 * sizeof(int32_t));
    memcpy(_d_1, _lit_0, 5 * sizeof(int32_t));
    Array_i32 arr = {.data = _d_1, .length = 5, .capacity = 5};
    Array_i32 evens = tsc_array_filter_i32(arr, _lambda_0_bool_adapter);
    tsc_out_u64((uint64_t)evens.length);
    tsc_out_ch('\n');
    tsc_out_i32(evens.data[0]);
    tsc_out_ch('\n');
    tsc_array_free_i32(&evens);
    tsc_array_free_i32(&arr);
    return 0;
}
