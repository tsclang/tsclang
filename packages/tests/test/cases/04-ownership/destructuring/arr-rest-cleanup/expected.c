#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;

void test(void) {
    int32_t _lit_0[] = {1, 2, 3};
    Array_i32 arr = {.data = _lit_0, .length = 3, .capacity = 3};
    const int32_t first = arr.data[0];
    Array_i32 rest = tsc_array_slice_i32(arr, 1, (int32_t)arr.length);
    tsc_out_i32(first);
    tsc_out_ch('\n');
    tsc_out_u64((uint64_t)rest.length);
    tsc_out_ch('\n');
    tsc_array_free_i32(&rest);
}

int main(void) {
    TSC_INIT();
    test();
    return 0;
}
