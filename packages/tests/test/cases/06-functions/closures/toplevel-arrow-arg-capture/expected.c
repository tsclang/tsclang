#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;

static int32_t total;

static void _lambda_0_void(void *_env, int32_t x) {
    total = (int32_t)((uint32_t)total + (uint32_t)x);
}

static void _lambda_0_void_adapter(int32_t _p0) {
    _lambda_0_void(((void *)0), _p0);
}

static int32_t total = 0;

int main(void) {
    TSC_INIT();
    int32_t _lit_0[] = {1, 2, 3};
    int32_t *_d_1 = (int32_t*)_tsc_arr_data_alloc(3 * sizeof(int32_t));
    memcpy(_d_1, _lit_0, 3 * sizeof(int32_t));
    Array_i32 arr = {.data = _d_1, .length = 3, .capacity = 3};
    tsc_array_foreach_i32(arr, _lambda_0_void_adapter);
    tsc_out_i32(total);
    tsc_out_ch('\n');
    tsc_array_free_i32(&arr);
    return 0;
}
