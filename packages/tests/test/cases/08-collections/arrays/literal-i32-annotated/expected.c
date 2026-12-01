#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;

int main(void) {
    TSC_INIT();
    int32_t _lit_0[] = {1, 2, 3};
    Array_i32 a = {.data = _lit_0, .length = 3, .capacity = 3};
    tsc_out_i32(a.data[0]);
    tsc_out_ch('\n');
    tsc_out_i32(a.data[2]);
    tsc_out_ch('\n');
    return 0;
}
