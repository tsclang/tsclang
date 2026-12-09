#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;
typedef struct { bool has_value; int32_t value; } opt_i32;

int main(void) {
    TSC_INIT();
    int32_t _lit_0[] = {1, 2, 3};
    int32_t *_d_1 = (int32_t*)_tsc_arr_data_alloc(3 * sizeof(int32_t));
    memcpy(_d_1, _lit_0, 3 * sizeof(int32_t));
    Array_i32 arr = {.data = _d_1, .length = 3, .capacity = 3};
    opt_i32 x = tsc_array_pop_i32(&arr);
    tsc_out_i32((int32_t)(x.value));
    tsc_out_ch('\n');
    tsc_out_u64((uint64_t)arr.length);
    tsc_out_ch('\n');
    tsc_array_free_i32(&arr);
    return 0;
}
