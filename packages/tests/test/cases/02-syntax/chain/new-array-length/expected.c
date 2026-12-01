#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;

int main(void) {
    TSC_INIT();
    tsc_out_u64((uint64_t)tsc_array_create_i32(5).length);
    tsc_out_ch('\n');
    return 0;
}
