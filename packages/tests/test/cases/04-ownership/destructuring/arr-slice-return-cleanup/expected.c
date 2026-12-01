#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;

Array_i32 getTail(void) {
    int32_t _lit_0[] = {1, 2, 3, 4};
    Array_i32 arr = {.data = _lit_0, .length = 4, .capacity = 4};
    return tsc_array_slice_i32(arr, 2, (int32_t)arr.length);
}

int main(void) {
    TSC_INIT();
    Array_i32 tail = getTail();
    tsc_out_i32(tail.data[0]);
    tsc_out_ch('\n');
    tsc_out_u64((uint64_t)tail.length);
    tsc_out_ch('\n');
    return 0;
}
