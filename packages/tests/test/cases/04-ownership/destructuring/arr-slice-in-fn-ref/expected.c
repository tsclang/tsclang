#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;

Array_i32 take_ref_Array_i32(const Array_i32 *arr) {
    return tsc_array_slice_i32((*arr), 1, (int32_t)(*arr).length);
}

int main(void) {
    TSC_INIT();
    int32_t _lit_0[] = {10, 20, 30};
    Array_i32 src = {.data = _lit_0, .length = 3, .capacity = 3};
    Array_i32 sub = take_ref_Array_i32(&src);
    tsc_out_i32(sub.data[0]);
    tsc_out_ch('\n');
    tsc_out_u64((uint64_t)src.length);
    tsc_out_ch('\n');
    return 0;
}
