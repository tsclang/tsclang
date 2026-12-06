#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;

int main(void) {
    TSC_INIT();
    Array_i32 a = tsc_array_create_i32(2);
    Array_i32 b = tsc_array_create_i32(2);
    tsc_array_push_i32(&a, 1);
    tsc_array_push_i32(&a, 2);
    b = a;
    a = (Array_i32){0};
    tsc_out_u64((uint64_t)b.length);
    tsc_out_ch('\n');
    tsc_out_i32(b.data[1]);
    tsc_out_ch('\n');
    tsc_array_free_i32(&b);
    return 0;
}
