#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;

int main(void) {
    TSC_INIT();
    int32_t _lit_0[] = {1, 2};
    Array_i32 arr = {.data = _lit_0, .length = 2, .capacity = 2};
    tsc_array_resize_i32(&arr, 4, 99);
    tsc_out_u64((uint64_t)arr.length);
    tsc_out_ch('\n');
    tsc_out_i32(arr.data[3]);
    tsc_out_ch('\n');
    tsc_array_free_i32(&arr);
    return 0;
}
