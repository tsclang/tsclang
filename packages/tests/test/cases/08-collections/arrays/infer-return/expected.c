#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;

Array_i32 makeArr(void) {
    return tsc_array_create_i32(3);
}

int main(void) {
    TSC_INIT();
    Array_i32 a = makeArr();
    a.data[0] = 42;
    a.data[1] = 7;
    a.data[2] = 99;
    tsc_out_i32(a.data[0]);
    tsc_out_ch('\n');
    tsc_out_i32(a.data[1]);
    tsc_out_ch('\n');
    tsc_out_i32(a.data[2]);
    tsc_out_ch('\n');
    tsc_array_free_i32(&a);
    return 0;
}
