#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;

int main(void) {
    TSC_INIT();
    int32_t _lit_0[] = {10, 20, 30};
    Array_i32 arr = {.data = _lit_0, .length = 3, .capacity = 3};
    tsc_out_i32((int)tsc_array_index_of_i32(arr, 20));
    tsc_out_ch('\n');
    tsc_out_i32((int)tsc_array_index_of_i32(arr, 99));
    tsc_out_ch('\n');
    return 0;
}
