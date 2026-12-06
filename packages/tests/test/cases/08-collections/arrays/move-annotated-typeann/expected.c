#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;

int main(void) {
    TSC_INIT();
    int32_t _lit_0[] = {1, 2, 3};
    Array_i32 a = {.data = _lit_0, .length = 3, .capacity = 3};
    Array_i32 b = a;
    a = (Array_i32){0};
    tsc_out_u64((uint64_t)b.length);
    tsc_out_ch('\n');
    return 0;
}
