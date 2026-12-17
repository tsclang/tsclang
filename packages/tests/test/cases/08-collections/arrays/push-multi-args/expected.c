#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;

void probe(void) {
    Array_i32 a = {.data = NULL, .length = 0, .capacity = 0};
    tsc_array_push_i32(&a, 1);
    tsc_array_push_i32(&a, 2);
    tsc_array_push_i32(&a, 3);
    tsc_out_u64((uint64_t)a.length);
    tsc_out_ch('\n');
    tsc_out_i32(a.data[0]);
    tsc_out_ch('\n');
    tsc_out_i32(a.data[1]);
    tsc_out_ch('\n');
    tsc_out_i32(a.data[2]);
    tsc_out_ch('\n');
    double n = 10.0;
    tsc_array_push_i32(&a, n);
    tsc_array_push_i32(&a, n + 1);
    tsc_out_u64((uint64_t)a.length);
    tsc_out_ch('\n');
    tsc_out_i32(a.data[3]);
    tsc_out_ch('\n');
    tsc_out_i32(a.data[4]);
    tsc_out_ch('\n');
    (a).length;
    tsc_out_u64((uint64_t)a.length);
    tsc_out_ch('\n');
    tsc_array_free_i32(&a);
}

int main(void) {
    TSC_INIT();
    probe();
    return 0;
}
