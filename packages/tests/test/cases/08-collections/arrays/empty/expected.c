#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;

int main(void) {
    TSC_INIT();
    Array_i32 arr = {.data = NULL, .length = 0, .capacity = 0};
    tsc_out_u64((uint64_t)arr.length);
    tsc_out_ch('\n');
    return 0;
}
