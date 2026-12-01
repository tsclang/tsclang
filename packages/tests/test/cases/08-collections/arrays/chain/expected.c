#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;

int main(void) {
    TSC_INIT();
    Array_i32 arr = tsc_array_create_i32(50);
    tsc_array_resize_i32(&arr, 10, 0);
    tsc_array_fill_i32(&arr, 7, 0, 5);
    tsc_out_i32(arr.data[0]);
    tsc_out_ch('\n');
    tsc_out_i32(arr.data[4]);
    tsc_out_ch('\n');
    tsc_out_i32(arr.data[5]);
    tsc_out_ch('\n');
    tsc_array_free_i32(&arr);
    return 0;
}
