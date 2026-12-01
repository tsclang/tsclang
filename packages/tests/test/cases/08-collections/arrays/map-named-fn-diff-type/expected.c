#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;
typedef struct { double *data; size_t length; size_t capacity; } Array_f64;

double scale_i32(int32_t x) {
    return x * 2.0;
}

int main(void) {
    TSC_INIT();
    int32_t _lit_0[] = {1, 2, 3};
    Array_i32 arr = {.data = _lit_0, .length = 3, .capacity = 3};
    Array_f64 result = tsc_array_map_i32_f64(arr, scale_i32);
    tsc_out_f64((double)(result.data[0]));
    tsc_out_ch('\n');
    tsc_out_f64((double)(result.data[1]));
    tsc_out_ch('\n');
    tsc_out_f64((double)(result.data[2]));
    tsc_out_ch('\n');
    tsc_array_free_f64(&result);
    return 0;
}
