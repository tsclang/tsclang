#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;

int main(void) {
    TSC_INIT();
    Array_i32 arr = {.data = NULL, .length = 0, .capacity = 0};
    tsc_array_push_i32(&arr, 1);
    tsc_array_push_i32(&arr, 2);
    tsc_array_push_i32(&arr, 3);
    tsc_out_u64((uint64_t)arr.length);
    tsc_out_ch('\n');
    tsc_array_free_i32(&arr);
    return 0;
}
