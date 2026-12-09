#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;

size_t len_ref_Array_i32(const Array_i32 *r) {
    return r->length;
}

int main(void) {
    TSC_INIT();
    int32_t _lit_0[] = {1, 2, 3};
    int32_t *_d_1 = (int32_t*)_tsc_arr_data_alloc(3 * sizeof(int32_t));
    memcpy(_d_1, _lit_0, 3 * sizeof(int32_t));
    Array_i32 arr = {.data = _d_1, .length = 3, .capacity = 3};
    const int32_t first = arr.data[0];
    Array_i32 rest = tsc_array_slice_i32(arr, 1, (int32_t)arr.length);
    tsc_out_u64((uint64_t)len_ref_Array_i32(&arr));
    tsc_out_ch('\n');
    tsc_out_i32(first);
    tsc_out_ch('\n');
    tsc_array_free_i32(&rest);
    tsc_array_free_i32(&arr);
    return 0;
}
